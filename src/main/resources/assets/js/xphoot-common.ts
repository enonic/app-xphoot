// Tiny shared helpers for the host and player views. No dependencies.

/** The answers of a question, each shown with its colour and shape. */
export type Color = 'red' | 'blue' | 'green' | 'yellow';

/** Music for a question: the first of these with something to play. */
export interface QuestionAudio {
    songId?: string;
    deezerId?: string;
    audioId?: string;
}

/** A question of a game, as the game content has it. Players get it without the answer. */
export interface Question extends Partial<Record<Color, string>> {
    question: string;
    image?: string;
    audio?: QuestionAudio;
    /** Seconds to answer, if the question sets its own time. */
    time?: number | string;
    answer?: Color;
}

/** The phrase for each plural category of a count, e.g. {one: '{0} player', other: '{0} players'}. */
export type PluralPhrases = Partial<Record<Intl.LDMLPluralRule, string>> & {other: string};

/** The element the selector finds; the type says what the page has there (null where it may be missing). */
export const $ = <E extends Element | null = HTMLElement>(selector: string, root: ParentNode = document) =>
    root.querySelector(selector) as E;
export const $$ = <E extends Element = HTMLElement>(selector: string, root: ParentNode = document) =>
    [...root.querySelectorAll<E>(selector)];

/** Players' photos are squares of this many pixels: the phones make them so. */
export const AVATAR_SIZE = 192;

export const show = (el: HTMLElement) => {
    el.hidden = false;
};

export const hide = (el: HTMLElement) => {
    el.hidden = true;
};

/** Hides all the given panels except the one to show. */
export const showOnly = (panels: Iterable<HTMLElement>, panel: HTMLElement) => {
    for (const p of panels) {
        if (p !== panel) {
            hide(p);
        }
    }
    show(panel);
};

/** Fills {0}, {1}… in a phrase from the page config. */
export const format = (phrase: string | undefined, ...values: unknown[]) => String(phrase ?? '')
    .replace(/\{(\d+)\}/g, (match, i) => (i < values.length ? String(values[i]) : match));

/** The phrase for a count, e.g. {one: '{0} player', other: '{0} players'}, by the language's plural rules. */
export const plural = (lang: string, phrases: PluralPhrases, count: number) =>
    format(phrases[new Intl.PluralRules(lang).select(count)] ?? phrases.other, count);

/** An ordinal number, e.g. 2nd, from phrases by the language's ordinal rules. */
export const ordinal = (lang: string, phrases: PluralPhrases, number: number) =>
    format(phrases[new Intl.PluralRules(lang, {type: 'ordinal'}).select(number)] ?? phrases.other, number);

/** Fetches JSON; its type is what the caller expects from the service, not checked here. */
export const getJson = async <T = unknown>(url: string, params: Readonly<Record<string, string | number>> = {}): Promise<T> => {
    const target = new URL(url, location.href);
    for (const [key, value] of Object.entries(params)) {
        target.searchParams.set(key, value as string); // the URL API turns numbers into text
    }
    const response = await fetch(target);
    if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}: ${target}`);
    }
    return response.json();
};

const volumeFades = new WeakMap<HTMLMediaElement, object>();
const FADE_STEP = 50; // ms between volume steps: smooth to the ear

/**
 * Fades the volume of an audio element. Resolves when done, or never if superseded by another fade. On timers,
 * not animation frames: a tab behind another gets no frames, and its music would stay silent.
 */
export const fadeVolume = (audio: HTMLMediaElement, to: number, duration: number) => {
    const token = {};
    volumeFades.set(audio, token);
    const from = audio.volume;
    const start = performance.now();

    return new Promise<void>((resolve) => {
        const step = () => {
            if (volumeFades.get(audio) !== token) {
                return;
            }
            const t = duration > 0 ? Math.min((performance.now() - start) / duration, 1) : 1;
            audio.volume = Math.min(Math.max(from + (to - from) * t, 0), 1);
            if (t < 1) {
                setTimeout(step, FADE_STEP);
            } else {
                resolve();
            }
        };
        step();
    });
};

/**
 * What a page does with the messages of each action. Messages come from the network: their types say
 * what the page expects, but nothing checks that here, so pages check what matters to them.
 */
export type MessageHandlers<M> = {readonly [A in keyof M]: (msg: M[A]) => void};

export interface SocketOptions<M> {
    onOpen?: () => void;
    onClose?: () => void;
    handlers: MessageHandlers<M>;
}

export interface GameSocket {
    /** Returns false if the message could not be sent because the socket is not open. */
    send(msg: object): boolean;
    /** In a game, the server is pinged every second, so a dead connection is replaced before anything is missed. */
    keepAlive(inGame: boolean): void;
}

/**
 * Opens a game websocket that reconnects automatically and sends keep-alives.
 * Incoming messages are dispatched to handlers by their "action".
 */
// A phone that misses a question's start waits for the reconnect, so a dead connection must show quickly:
// a pong takes well under a second, and a needless reconnect costs only a moment.
const PING_INTERVAL = 5_000;
const PONG_TIMEOUT = 3_000;
// During a game, chatty: a ping a second, and a connection without an answer for 2.5 s is replaced. The server
// only answers a ping, so this costs it next to nothing, even with a hundred phones.
const GAME_PING_INTERVAL = 1_000;
const GAME_PONG_TIMEOUT = 2_500;
/** For the check when the page is visible again, as the player is looking at it now. */
const CHECK_TIMEOUT = 1_500;
/** Hidden this long, the page was most likely frozen (a locked phone): its socket is replaced without asking. */
const LONG_HIDDEN = 10_000;
/** Waits before each try to connect again: the first one is quick, then they slow down while the network is gone. */
const RECONNECT_DELAYS = [250, 1_000, 2_000, 4_000, 8_000];

/**
 * A websocket that keeps itself connected. Phones drop or freeze connections while the screen is off,
 * often without a close event, so the server is pinged regularly and right after the page becomes
 * visible again; a socket that does not answer is replaced at once.
 */
export const createSocket = <M>(url: string, {onOpen, onClose, handlers}: SocketOptions<M>): GameSocket => {
    let ws: WebSocket | null | undefined;
    let pingId: number | undefined, pongTimeoutId: number | undefined, reconnectId: number | undefined;
    let closed = true;
    let attempts = 0;
    let inGame = false;
    /** When the oldest ping still unanswered times out: a later ping does not put that off. */
    let pongDeadline: number | null = null;
    let hiddenAt: number | null = document.visibilityState === 'hidden' ? performance.now() : null;

    const connect = () => {
        clearTimeout(reconnectId);
        const socket = new WebSocket(url, ['game']);
        ws = socket;

        socket.addEventListener('open', () => {
            if (socket !== ws) {
                return;
            }
            closed = false;
            attempts = 0;
            pingId = setInterval(ping, inGame ? GAME_PING_INTERVAL : PING_INTERVAL);
            onOpen?.();
        });

        socket.addEventListener('close', () => {
            if (socket === ws) {
                lost(RECONNECT_DELAYS[Math.min(attempts++, RECONNECT_DELAYS.length - 1)]);
            }
        });

        socket.addEventListener('message', (event) => {
            if (socket !== ws) {
                return;
            }
            clearTimeout(pongTimeoutId); // any message shows the connection is alive
            pongDeadline = null;
            const msg: {action?: unknown} = JSON.parse(event.data);
            (handlers as Partial<Record<string, (msg: unknown) => void>>)[msg.action as string]?.(msg);
        });
    };

    /** Drops the current socket (without waiting for it to close) and reconnects after the delay. */
    const lost = (delay: number) => {
        clearInterval(pingId);
        clearTimeout(pongTimeoutId);
        pongDeadline = null;
        const old = ws;
        ws = null;
        try {
            old?.close();
        } catch {
            // already closed
        }
        if (!closed) {
            closed = true;
            onClose?.();
        }
        clearTimeout(reconnectId);
        reconnectId = setTimeout(connect, delay);
    };

    const ping = (timeout = inGame ? GAME_PONG_TIMEOUT : PONG_TIMEOUT) => {
        if (ws?.readyState !== WebSocket.OPEN) {
            return;
        }
        ws.send('{"action":"ping"}');
        const deadline = performance.now() + timeout;
        if (pongDeadline === null || deadline < pongDeadline) {
            pongDeadline = deadline;
            clearTimeout(pongTimeoutId);
            pongTimeoutId = setTimeout(() => lost(0), timeout);
        }
    };

    // Coming back from a locked screen or a background tab: check the connection right away
    const check = () => {
        if (document.visibilityState !== 'visible') {
            hiddenAt ??= performance.now();
            return;
        }
        const hidden = hiddenAt === null ? 0 : performance.now() - hiddenAt;
        hiddenAt = null;
        if (ws?.readyState === WebSocket.OPEN && hidden < LONG_HIDDEN) {
            ping(CHECK_TIMEOUT);
        } else if (ws?.readyState === WebSocket.OPEN) {
            // iOS keeps a frozen socket looking open: waiting for its pong would only make the player wait
            lost(0);
        } else if (!ws || ws.readyState !== WebSocket.CONNECTING) {
            lost(0);
        }
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('pagehide', () => {
        hiddenAt ??= performance.now();
    });
    window.addEventListener('online', check);

    connect();

    return {
        /** Returns false if the message could not be sent because the socket is not open. */
        send(msg) {
            if (ws?.readyState !== WebSocket.OPEN) {
                return false;
            }
            ws.send(JSON.stringify(msg));
            return true;
        },
        keepAlive(playing) {
            if (playing === inGame) {
                return;
            }
            inGame = playing;
            if (ws?.readyState === WebSocket.OPEN) {
                clearInterval(pingId);
                pingId = setInterval(ping, inGame ? GAME_PING_INTERVAL : PING_INTERVAL);
            }
        }
    };
};

/** Letters and digits of big screen codes: none that look alike (0 and o, 1, i and l). */
const SCREEN_CODE_LETTERS = '23456789abcdefghjkmnpqrstuvwxyz';

/** A new, random big screen code. */
export const newScreenCode = () => {
    let code = '';
    while (code.length < 8) {
        // 256 is no multiple of 31: the few top values are skipped, so every letter is as likely
        const byte = crypto.getRandomValues(new Uint8Array(1))[0];
        code += byte < 248 ? SCREEN_CODE_LETTERS[byte % SCREEN_CODE_LETTERS.length] : '';
    }
    return code;
};

/** The colours of the circles with a player's initial, the answer colours. */
const AVATAR_COLORS = ['red', 'blue', 'green', 'yellow'];
const AVATAR_COLOR_CLASSES = AVATAR_COLORS.map((color) => `avatar-${color}`);

/** A small number for a nick, the same every time. */
const hash = (text: string) => {
    let value = 0;
    for (const char of text) {
        value = (value * 31 + char.codePointAt(0)!) % 100003;
    }
    return value;
};

/**
 * A player without a photo: the first letter of their nick in a coloured circle, the colour picked by the
 * nick, so the phone and the big screen show the same.
 */
export const avatarLook = (nick: string) => ({
    initial: ([...nick.trim()][0] ?? '?').toUpperCase(),
    color: AVATAR_COLORS[hash(nick.trim()) % AVATAR_COLORS.length]
});

/** Draws the initial on an element with the avatar-initial style, which shows data-initial; none for no nick. */
export const showInitial = (element: HTMLElement, nick: string | null) => {
    const look = nick?.trim() ? avatarLook(nick) : null;
    element.classList.toggle('avatar-initial', !!look);
    for (const name of AVATAR_COLOR_CLASSES) {
        element.classList.toggle(name, name === `avatar-${look?.color}`);
    }
    if (look) {
        element.dataset.initial = look.initial;
    } else {
        element.removeAttribute('data-initial');
    }
};
