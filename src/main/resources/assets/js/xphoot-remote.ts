import {$, $$, show, hide, createSocket, format, plural, newScreenCode, AVATAR_SIZE} from './xphoot-common.js';
import type {PluralPhrases} from './xphoot-common.js';
import './xphoot-pwa.js';

/** The page config, from the remote controller. */
interface RemoteConfig {
    wsUrl: string;
    /** The big screen page: it shows a game at screenUrl/<screen code>. */
    screenUrl: string;
    /** The remote control page: with #pin=<game PIN>, it asks for the host PIN only. */
    remoteUrl: string;
    games: {id: string; name: string}[];
    /** The quiz picked by the link, ?game=<id>, or ''. */
    selectedGame: string;
    /** Whether starting a game takes the site's start PIN. */
    startPin: boolean;
    lang: string;
    t: {
        remote: Record<'connect' | 'noGame' | 'locked' | 'gamePinMissing' | 'hostPinMissing' | 'newHostPinMissing'
            | 'hostPinWrong' | 'notConnected' | 'quizMissing' | 'lobby' | 'question' | 'answers' | 'scores' | 'over'
            | 'resume' | 'pause' | 'mute' | 'remove' | 'connectionLost' | 'reconnected' | 'leave'
            | 'newGame' | 'replaced' | 'startPinMissing' | 'startPinWrong' | 'startLocked'
            | 'shareControl' | 'copyControl' | 'controlCopied', string> & {answered: string; screens: PluralPhrases};
        host: {joined: PluralPhrases};
    };
}

/** The game this page controls, kept in sessionStorage so a reload goes on controlling it. */
interface Controlled {
    pin: string;
    hostPin: string;
}

/** Where the game is, as the server sends it. From the network: checked before use. */
interface RemoteState {
    phase?: unknown;
    /** Counts the game's changes: a state with a lower one came late. */
    revision?: unknown;
    step?: unknown;
    remaining?: unknown;
    screens?: unknown;
    question?: unknown;
    questions?: unknown;
    answered?: unknown;
    players?: unknown;
    paused?: unknown;
    muted?: unknown;
    canPause?: unknown;
    canNext?: unknown;
}

interface RemoteMessages {
    joinAck: {
        error?: unknown; errorType?: unknown; pin?: unknown; name?: unknown; gameId?: unknown; created?: unknown;
        /** The code big screens show the game with. */
        screen?: unknown;
    };
    remoteState: {state?: RemoteState};
    /** Another device controls the game now. */
    replaced: {pin?: unknown};
    /** A player's photo, as a JPEG data URL: the server sends each once. */
    avatar: {nick?: unknown; avatar?: unknown};
}

const data: RemoteConfig = JSON.parse(document.body.dataset.config!);
const {lang, t} = data;

const PIN_PATTERN = /^\d{5}$/;
const HOST_PIN_PATTERN = /^[A-Za-z0-9]{4,32}$/;
const CONTROLLED_KEY = 'xphoot-remote-game';

const message = $('#message');
const connection = $('#connection');
const quizSelect = $<HTMLSelectElement>('#quiz');
const newHostPinInput = $<HTMLInputElement>('#newHostPin');
// only when the site wants one to start a game
const startPinInput = data.startPin ? $<HTMLInputElement>('#startPin') : null;
$('#startPinField').hidden = !startPinInput;
const gamePinInput = $<HTMLInputElement>('#gamePin');
const hostPinInput = $<HTMLInputElement>('#hostPin');
let controlled: Controlled | null = loadControlled(); // after a reload, the game this page controlled
let joined = !!controlled; // a reload or a reconnect joins again
let wasConnected = false;

// The installed app opened with a link while this window controls a game: it stays on the game (see xphoot-pwa)
addEventListener('applaunch', (event) => {
    if (controlled) {
        event.preventDefault();
    }
});
let pendingStart: {hostPin: string; gameId: string} | null = null; // a game this page asked to start
const startButton = $<HTMLButtonElement>('#startForm button[type="submit"]');
let tickTimer: ReturnType<typeof setTimeout> | undefined;
let reconnectedTimer: ReturnType<typeof setTimeout> | undefined;

const socket = createSocket<RemoteMessages>(data.wsUrl, {
    onOpen() {
        if (wasConnected) {
            connection.textContent = t.remote.reconnected;
            clearTimeout(reconnectedTimer);
            reconnectedTimer = setTimeout(() => {
                if (connection.textContent === t.remote.reconnected) {
                    connection.textContent = '';
                }
            }, 2000);
        }
        wasConnected = true;
        if (joined) {
            join();
        }
    },
    onClose() {
        clearTimeout(tickTimer);
        connection.textContent = t.remote.connectionLost;
        setPendingStart(null); // its reply will not come: starting again is up to the host
    },
    handlers: {
        joinAck: handleJoinAck,
        remoteState: (msg) => isNewer(msg.state ?? {}) && showState(msg.state ?? {}),
        replaced: handleReplaced,
        avatar: handleAvatar
    }
});

for (const game of data.games) {
    quizSelect.add(new Option(game.name, game.id, false, game.id === data.selectedGame));
}

// The remote control link from the big screen has the game PIN: #pin=12345. Only the host PIN is left.
const linked = new URLSearchParams(location.hash.substring(1)).get('pin') ?? '';
if (PIN_PATTERN.test(linked)) {
    gamePinInput.value = linked;
    hide($('#startForm'));
    hostPinInput.focus();
} else {
    (data.selectedGame ? newHostPinInput : quizSelect).focus();
}

$('#startForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (pendingStart) {
        return; // one game at a time: a second would take the remote control from the first
    }
    clearInvalid();
    const hostPin = newHostPinInput.value.trim();
    const startPin = startPinInput?.value.trim() ?? '';
    if (!quizSelect.value) {
        invalid(quizSelect, t.remote.quizMissing);
    } else if (!HOST_PIN_PATTERN.test(hostPin)) {
        invalid(newHostPinInput, t.remote.newHostPinMissing);
    } else if (startPinInput && !startPin) {
        invalid(startPinInput, t.remote.startPinMissing);
    } else if (!socket.send({action: 'join', role: 'control', gameId: quizSelect.value, hostPin, screen: newScreenCode(),
        ...(startPinInput ? {startPin} : {})})) {
        showError(t.remote.notConnected);
    } else {
        setPendingStart({hostPin, gameId: quizSelect.value});
    }
});

/** Start waits for the game it asked for: the button is off meanwhile. */
function setPendingStart(start: typeof pendingStart) {
    pendingStart = start;
    startButton.disabled = !!start;
}

$('#connectForm').addEventListener('submit', (event) => {
    event.preventDefault();
    clearInvalid();
    const pin = gamePinInput.value.trim();
    const hostPin = hostPinInput.value.trim();
    if (!PIN_PATTERN.test(pin)) {
        invalid(gamePinInput, t.remote.gamePinMissing);
    } else if (!HOST_PIN_PATTERN.test(hostPin)) {
        invalid(hostPinInput, hostPin ? t.remote.hostPinWrong : t.remote.hostPinMissing);
    } else {
        controlled = {pin, hostPin};
        if (!join()) {
            showError(t.remote.notConnected);
        }
    }
});

$('#goButton').addEventListener('click', () => command('go'));
$('#pauseButton').addEventListener('click', () => command('pause'));
$('#nextButton').addEventListener('click', () => command('next'));
// the big screens' sound
$('#muteButton').addEventListener('click', () => command('mute'));
// a sound on the big screens, for fun: sleigh bells at Christmas, else cheers
const soundButton = $<HTMLButtonElement>('#soundButton');
soundButton.addEventListener('click', () => command('sound'));
$('#leaveButton').addEventListener('click', leave);
$('#newGameButton').addEventListener('click', leave);


function join() {
    return !!controlled && socket.send({action: 'join', role: 'remote', pin: controlled.pin, hostPin: controlled.hostPin});
}

/**
 * Stops controlling the game and shows the forms again: to host another game, or control another one.
 * The game waits for a remote control to take it over with its game PIN and host PIN.
 */
function leave() {
    forgetControlled();
    location.replace(location.pathname);
}

function command(name: string, nick?: string) {
    socket.send({action: 'remote', pin: controlled?.pin, command: name, nick});
}

function invalid(input: HTMLInputElement | HTMLSelectElement, text: string) {
    input.setAttribute('aria-invalid', 'true');
    if (input instanceof HTMLInputElement) {
        input.select();
    }
    input.focus();
    showError(text);
}

function clearInvalid() {
    for (const input of [quizSelect, newHostPinInput, startPinInput, gamePinInput, hostPinInput]) {
        if (!input) {
            continue;
        }
        input.removeAttribute('aria-invalid');
    }
}

/** Back to the forms, e.g. when the game ended while the phone slept. */
function showForms() {
    joined = false;
    socket.keepAlive(false);
    controlled = null;
    clearTimeout(tickTimer);
    forgetControlled();
    hide($('#controlPanel'));
    show($('#connectPanel'));
}

/** Another device took the game over: this page no longer controls it. */
function handleReplaced(msg: RemoteMessages['replaced']) {
    if (controlled && String(msg.pin) === controlled.pin) {
        gamePinInput.value = controlled.pin; // to take it back
        showForms();
        showError(t.remote.replaced);
    }
}

// The revision of the game's state shown
let shownRevision = -1;

/**
 * Whether a state is not older than the one shown: the server sends each change as it is made, and two
 * changes made at about the same time can arrive the other way round.
 */
function isNewer({revision}: RemoteState) {
    if (typeof revision !== 'number') {
        return true;
    }
    if (revision < shownRevision) {
        return false;
    }
    shownRevision = revision;
    return true;
}

function handleJoinAck(msg: RemoteMessages['joinAck']) {
    shownRevision = -1; // another game, or the same one again
    const starting = pendingStart;
    setPendingStart(null);
    if (msg.error) {
        showForms();
        if (starting && msg.errorType === 'notConnected') {
            showError(t.remote.notConnected); // the start did not take: start again
        } else if (starting && startPinInput && msg.errorType === 'wrongStartPin') {
            invalid(startPinInput, t.remote.startPinWrong);
        } else if (starting && msg.errorType === 'startLocked') {
            showError(t.remote.startLocked);
        } else if (starting) {
            invalid(msg.errorType === 'wrongGame' ? quizSelect : newHostPinInput,
                msg.errorType === 'wrongGame' ? t.remote.quizMissing : t.remote.newHostPinMissing);
        } else if (msg.errorType === 'wrongHostPin') {
            invalid(hostPinInput, t.remote.hostPinWrong);
        } else if (msg.errorType === 'locked') {
            showError(t.remote.locked);
        } else {
            invalid(gamePinInput, t.remote.noGame);
        }
        return;
    }
    const pin = String(msg.pin);
    if (starting && msg.created === true) {
        controlled = {pin, hostPin: starting.hostPin};
    }
    if (!controlled || controlled.pin !== pin) {
        return; // not the game asked for
    }
    joined = true;
    socket.keepAlive(true); // controlling a game: a dead connection is replaced within seconds
    saveControlled(controlled);
    showError('');
    hide($('#connectPanel'));
    show($('#controlPanel'));
    $('#gameName').textContent = typeof msg.name === 'string' ? msg.name : '';
    $('#pin').textContent = pin;

    // big screens show the game with its screen code: any number of them
    const screen = typeof msg.screen === 'string' && /^[a-z0-9]{8}$/.test(msg.screen) ? msg.screen : '';
    const screenLink = $<HTMLAnchorElement>('#screenLink');
    screenLink.href = `${data.screenUrl}/${screen}`;
    const shared = {title: `xpHoot: ${$('#gameName').textContent}`, url: screenLink.href};
    $('#shareScreen').hidden = !screen || !navigator.canShare?.(shared);
    $('#shareScreen').onclick = () => {
        navigator.share(shared).catch(() => {}); // the host may close the share sheet
    };
    $('#screenCode').textContent = screen;
    $('#screen').hidden = !screen;
    showHandOver(pin);
}

/**
 * The link to this game's remote control, for another device, e.g. a co-host's phone: it has the game
 * PIN, so only the host PIN is left to enter there. Shared where the browser can share, else copied.
 */
function showHandOver(pin: string) {
    const link = {title: `xpHoot: ${$('#gameName').textContent}`, url: `${data.remoteUrl}#pin=${encodeURIComponent(pin)}`};
    const canShare = !!navigator.canShare?.(link);
    const button = $<HTMLButtonElement>('#shareControl');
    const copied = $('#controlCopied');
    button.textContent = canShare ? t.remote.shareControl : t.remote.copyControl;
    copied.textContent = '';
    button.onclick = () => {
        if (canShare) {
            navigator.share(link).catch(() => {}); // the host may close the share sheet
            return;
        }
        navigator.clipboard.writeText(link.url).then(
            () => {
                copied.textContent = t.remote.controlCopied;
            },
            () => {
                copied.textContent = link.url; // no clipboard, e.g. on plain http: the link to copy by hand
            }
        );
    };
}

function showError(text: string) {
    message.textContent = text;
}

// Players' photos, by nick: the host sees them here and can remove a player whose photo does not belong
const avatars = new Map<string, string>();

/** A player's photo; null when the player has left the game, so whoever takes the nick next does not get it. */
function handleAvatar({nick, avatar}: RemoteMessages['avatar']) {
    if (typeof nick !== 'string') {
        return;
    }
    if (avatar === null) {
        avatars.delete(nick);
    } else if (typeof avatar === 'string' && avatar.startsWith('data:image/jpeg;base64,')) {
        avatars.set(nick, avatar);
    } else {
        return;
    }
    for (const element of $$('#players .avatar')) {
        if (element.dataset.nick === nick) {
            element.replaceWith(avatarOf(nick));
        }
    }
}

/** A player's photo, or an empty circle: decorative, as the nick is next to it. */
function avatarOf(nick: string) {
    const img = document.createElement('img');
    img.className = 'avatar';
    img.alt = '';
    img.width = img.height = AVATAR_SIZE;
    img.dataset.nick = nick;
    const photo = avatars.get(nick);
    if (photo) {
        img.src = photo;
    } else {
        img.classList.add('avatar-none');
    }
    return img;
}

/** Shows where the game is, and the buttons that make sense there. */
function showState(state: RemoteState) {
    const count = (value: unknown) => (Number.isInteger(value) && (value as number) >= 0 ? value as number : 0);
    const players = Array.isArray(state.players) ? state.players.filter((nick): nick is string => typeof nick === 'string') : [];
    const phase = String(state.phase);

    const status = {
        lobby: t.remote.lobby,
        question: format(t.remote.question, count(state.question), count(state.questions)),
        answers: t.remote.answers,
        scores: t.remote.scores,
        over: t.remote.over
    }[phase] ?? '';
    $('#status').replaceChildren(status);
    if (phase === 'question' && count(state.answered)) {
        // on one line in the bar, under the question while the game is on
        const separator = document.createElement('span');
        separator.className = 'separator';
        separator.textContent = ' · ';
        const answered = document.createElement('span');
        answered.className = 'answered';
        answered.textContent = format(t.remote.answered, count(state.answered), players.length);
        $('#status').append(separator, answered);
    }
    // the layout follows the game: set up in the lobby, playing after Go!
    $('#controlPanel').dataset.phase = phase;

    const lobby = phase === 'lobby';
    const goButton = $<HTMLButtonElement>('#goButton');
    goButton.hidden = !lobby;
    goButton.disabled = players.length === 0;

    const pauseButton = $<HTMLButtonElement>('#pauseButton');
    pauseButton.textContent = state.paused === true ? t.remote.resume : t.remote.pause;
    pauseButton.setAttribute('aria-pressed', String(state.paused === true));
    pauseButton.disabled = state.canPause !== true;
    const nextButton = $<HTMLButtonElement>('#nextButton');
    nextButton.disabled = state.canNext !== true;
    // Pause and Next only during the questions; Mute until the game is over
    const questions = ['question', 'answers', 'scores'].includes(phase);
    pauseButton.hidden = !questions;
    nextButton.hidden = !questions;
    $('#muteButton').setAttribute('aria-pressed', String(state.muted === true));
    soundButton.disabled = state.muted === true; // the big screens would not play it
    $('.controls').hidden = phase === 'over';
    // once the game is over, leaving is the next step: in the action bar
    $('#leaveButton').hidden = phase === 'over';
    $('#newGameButton').hidden = phase !== 'over';

    $('#lobby').hidden = !lobby;
    if (lobby) {
        $('#playersTitle').textContent = plural(lang, t.host.joined, players.length);
        $('#players').replaceChildren(...players.map((nick) => {
            const name = document.createElement('span');
            name.textContent = nick;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'remove';
            remove.textContent = '×';
            remove.setAttribute('aria-label', format(t.remote.remove, nick));
            remove.addEventListener('click', () => command('remove', nick));
            const li = document.createElement('li');
            li.append(avatarOf(nick), name, remove);
            return li;
        }));
    }
    $('#screens').textContent = plural(lang, t.remote.screens, count(state.screens));

    // when the step's time is up, the server moves the game on, also with no big screen to tell it
    clearTimeout(tickTimer);
    if (typeof state.remaining === 'number' && state.paused !== true && controlled) {
        const {pin} = controlled;
        const step = state.step;
        tickTimer = setTimeout(() => socket.send({action: 'tick', pin, step}), Math.max(0, state.remaining));
    }
}

function saveControlled(game: Controlled) {
    try {
        sessionStorage.setItem(CONTROLLED_KEY, JSON.stringify(game));
    } catch {
        // storage unavailable: a reload asks again
    }
}

/**
 * The game this page controlled, after a reload or when going back to the page; a link to the page, e.g.
 * Host a game on the front page, always shows the forms.
 */
function loadControlled(): Controlled | null {
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (navigation?.type !== 'reload' && navigation?.type !== 'back_forward') {
        forgetControlled();
        return null;
    }
    try {
        const game = JSON.parse(sessionStorage.getItem(CONTROLLED_KEY) || 'null') as Controlled | null;
        return game && PIN_PATTERN.test(game.pin) && HOST_PIN_PATTERN.test(game.hostPin) ? game : null;
    } catch {
        return null;
    }
}

function forgetControlled() {
    try {
        sessionStorage.removeItem(CONTROLLED_KEY);
    } catch {
        // storage unavailable: nothing was saved
    }
}
