// Running games, kept in lib-grid shared maps: visible to every script context and cluster node.
// Entries expire on their own, so games that are never finished are cleaned up too.

import {getMap} from '/lib/xp/grid';
import {key} from '/lib/xphoot/nick';

/** How a player did on a question. */
export interface QuestionResult {
    points: number;
    total: number;
    place: number;
}

/** Final scores, by nick. */
export type Scores = Record<string, number>;

/** The question being asked, or the last one. */
export interface CurrentQuestion {
    number: number;
    // as the host sent it: the server only passes it on and checks which answers it has
    question: unknown;
    startedAt: number;
    // while paused
    pausedAt?: number | null;
    // null while open
    correctAnswer: string | null;
    // once closed: by nick
    results?: Record<string, QuestionResult> | null;
}

export interface Game {
    gameId: string;
    // host session id, or null while it reconnects
    host: string | null;
    // the host page's secret: needed to take the game over again, e.g. after a reload
    hostKey?: string | null;
    // the PIN the host picked, in lower case: needed for remote controls
    hostPin?: string | null;
    // a game started on a remote control: the code of its big screen link, <host page>/<code>
    screen?: string | null;
    // wrong host PINs tried for a remote control; at MAX_PIN_TRIES, no more remotes can join
    pinTries?: number;
    // how many remote controls are connected
    remotes?: number;
    nicks: string[];
    // nick -> player session id, so the host can remove a player
    ids: Record<string, string>;
    current: CurrentQuestion | null;
    // once the quiz is over
    ended?: boolean;
    scores?: Scores;
}

/** A websocket session: {pin, host: true}, {pin, remote: true}, {pin, nick} or {pin, removed: true}. */
interface Session {
    pin: string;
    host?: true;
    remote?: true;
    nick?: string;
    removed?: true;
}

export type AddPlayerResult =
    | {nick: string; reconnect: boolean; game: Game; error?: undefined}
    | {error: 'wrongPin' | 'wrongNick' | 'removed'};

// pin -> game
const games = getMap<Record<string, Game>>(`${app.name}.games`);
// big screen code -> pin
const screens = getMap<Record<string, string>>(`${app.name}.screens`);
// websocket session id -> session
const sessions = getMap<Record<string, Session>>(`${app.name}.sessions`);

// Longest a game can sit idle; every change refreshes it
const TTL_SECONDS = 6 * 60 * 60;
// How long the final scores stay available to players who reconnect
const ENDED_TTL_SECONDS = 10 * 60;
// Wrong host PINs a game takes from remote controls, so a short PIN cannot be guessed by trying them all
const MAX_PIN_TRIES = 10;

/**
 * Starts a game on a new pin for the host session and returns the pin. Without a host key, the game
 * cannot be taken over again; the host PIN lets remote controls in.
 */
export const create = (hostId: string, gameId: string, hostKey: string | null, hostPin: string) => {
    const pin = newGame({gameId, host: hostId, hostKey, hostPin: hostPin.toLowerCase(), nicks: [], ids: {}, current: null});
    setSession(hostId, {pin, host: true});
    return pin;
};

/**
 * Starts a game from a remote control, before it has a big screen: the screen opens the link with the
 * screen code, and joins as its host with the host key it finds there (see findScreen and reconnectHost).
 * The remote control is in the game from the start. Returns the pin, or null if the code is taken.
 */
export const createFromRemote = (remoteId: string, gameId: string, hostKey: string, hostPin: string, screen: string) => {
    let taken = false;
    screens.modify({
        key: screen,
        func: (existing) => {
            taken = !!existing;
            return existing || '';
        },
        ttlSeconds: TTL_SECONDS
    });
    if (taken) {
        return null;
    }
    const pin = newGame({
        gameId, host: null, hostKey, hostPin: hostPin.toLowerCase(), screen, remotes: 1, nicks: [], ids: {}, current: null
    });
    screens.set({key: screen, value: pin, ttlSeconds: TTL_SECONDS});
    setSession(remoteId, {pin, remote: true});
    return pin;
};

/**
 * The game a big screen link leads to, while it runs: its pin, quiz and host key, for the big screen
 * to join as its host. Null if there is none.
 */
export const findScreen = (screen: string) => {
    const pin = screens.get(screen);
    const game = pin ? games.get(pin) : null;
    return pin && game && !game.ended && game.screen === screen && game.hostKey
        ? {pin, game: game.gameId, key: game.hostKey}
        : null;
};

/** Puts a game on a free pin and returns the pin. */
const newGame = (game: Game) => {
    let pin: string, created: boolean;
    do {
        pin = String(Math.floor(Math.random() * 90000) + 10000);
        created = false;
        modifyGame(pin, (existing) => {
            created = !existing;
            return existing || game;
        });
    } while (!created);
    return pin;
};

/**
 * Lets a host take over its running game again, e.g. after a reload; it needs the game's host key.
 * Returns false if the game is gone, or the key does not match.
 */
export const reconnectHost = (pin: string, hostId: string, gameId: string, hostKey: string | null) => {
    const game = modifyGame(pin, (existing) => {
        if (!existing || existing.ended || existing.gameId !== gameId || !sameKey(existing.hostKey, hostKey)) {
            return existing;
        }
        return {...existing, host: hostId};
    });
    if (game?.host !== hostId) {
        return false;
    }
    setSession(hostId, {pin, host: true});
    return true;
};

export type AddRemoteResult = {game: Game; error?: undefined} | {error: 'wrongPin' | 'wrongHostPin' | 'locked'};

/**
 * Adds a remote control to a running game; it needs the PIN its host picked, in any case. After
 * MAX_PIN_TRIES wrong ones, the game takes no more remotes. Returns {game} or {error}.
 */
export const addRemote = (pin: string, remoteId: string, hostPin: string | null): AddRemoteResult => {
    let error = null as 'wrongPin' | 'wrongHostPin' | 'locked' | null;
    const game = modifyGame(pin, (existing) => {
        error = null;
        if (!existing || existing.ended) {
            error = 'wrongPin';
            return existing;
        }
        if ((existing.pinTries ?? 0) >= MAX_PIN_TRIES) {
            error = 'locked';
            return existing;
        }
        if (!sameKey(existing.hostPin, hostPin?.toLowerCase() ?? null)) {
            error = 'wrongHostPin';
            return {...existing, pinTries: (existing.pinTries ?? 0) + 1};
        }
        return {...existing, remotes: (existing.remotes ?? 0) + 1};
    });
    if (error) {
        return {error};
    }
    setSession(remoteId, {pin, remote: true});
    return {game: game!}; // no error: there is a game
};

/** Whether a session is a remote control of the game. */
export const isRemote = (sessionId: string, pin: string) => {
    const session = sessions.get(sessionId);
    return !!session?.remote && session.pin === pin;
};

/** Whether a session is a remote control of any game. */
export const isRemoteSession = (sessionId: string) => !!sessions.get(sessionId)?.remote;

/** Whether a websocket session is the host of a game, the big screen. */
export const isHostSession = (sessionId: string) => !!sessions.get(sessionId)?.host;

/** The game's remote controls, as a websocket group. */
export const remoteGroup = (pin: string) => `${pin}/remote`;

/**
 * Adds a player to a game. A player rejoining with its previous session keeps its nick,
 * also after the game has ended. A player the host removed cannot rejoin with its previous session.
 * Returns {nick, reconnect, game} or {error: 'wrongPin' | 'wrongNick' | 'removed'}.
 */
export const addPlayer = (pin: string, playerId: string, nick: string, previousId: string | null): AddPlayerResult => {
    const previous = previousId ? sessions.get(previousId) : null;
    if (previous?.pin === pin && previous.removed) {
        return {error: 'removed'};
    }
    const reconnect = !!(previous?.pin === pin && previous.nick);
    if (reconnect) {
        nick = previous!.nick!; // a reconnect has a previous nick
    }

    // set by the modifier; the assertion keeps TypeScript from taking it for always null
    let error = null as 'wrongPin' | 'wrongNick' | null;
    const game = modifyGame(pin, (existing) => {
        error = null;
        if (!existing) {
            error = 'wrongPin';
            return null;
        }
        if (existing.ended) {
            error = reconnect ? null : 'wrongPin';
            return existing;
        }
        const ids = {...existing.ids, [nick]: playerId};
        // also Alice when alice is in: they would look the same on the scoreboard
        if (existing.nicks.includes(nick) || (!reconnect && existing.nicks.some((n) => key(n) === key(nick)))) {
            error = reconnect ? null : 'wrongNick';
            return error ? existing : {...existing, ids};
        }
        return {...existing, nicks: [...existing.nicks, nick], ids};
    });

    if (error) {
        return {error};
    }
    if (reconnect) {
        sessions.delete(previousId!);
    }
    setSession(playerId, {pin, nick});
    return {nick, reconnect, game: game!}; // no error: there is a game
};

/**
 * Removes a player from a game that has not started yet. The removed session cannot rejoin as that
 * player, but the nick is free again. Returns {sessionId} (null if not known), or null if nothing was removed.
 */
export const removePlayer = (pin: string, nick: string) => {
    let removed = null as {sessionId: string | null} | null;
    modifyGame(pin, (existing) => {
        removed = null;
        if (!existing || existing.ended || existing.current || !existing.nicks.includes(nick)) {
            return existing;
        }
        const {[nick]: sessionId, ...ids} = existing.ids ?? {};
        removed = {sessionId: sessionId ?? null};
        return {...existing, nicks: existing.nicks.filter((n) => n !== nick), ids};
    });
    if (removed?.sessionId) {
        setSession(removed.sessionId, {pin, removed: true});
    }
    return removed;
};

/** Session id of the game's host, or null while it is away or the game has ended. */
export const getHost = (pin: string) => {
    const game = games.get(pin);
    return (game && !game.ended && game.host) || null;
};

/** The question being asked, or the last one; null before the first or when there is no such game. */
export const getCurrent = (pin: string) => games.get(pin)?.current ?? null;

/** Nicks of everyone who joined the game, also players who left. */
export const getNicks = (pin: string): string[] => games.get(pin)?.nicks ?? [];

/**
 * Remembers the question being asked, so players who (re)connect late still get it. The host numbers
 * its questions; without a number the next one is used. Returns the question, numbered.
 */
export const beginQuestion = (pin: string, question: unknown, number: number | null) => modifyGame(pin, (existing) => {
    if (!existing || existing.ended) {
        return existing;
    }
    return {
        ...existing,
        current: {
            number: number || (existing.current?.number ?? 0) + 1,
            question,
            startedAt: Date.now(),
            correctAnswer: null
        }
    };
})?.current;

/**
 * Where an answer from a player session goes: {pin, nick, host, current} while its game has an open
 * question and its host is connected, otherwise null.
 */
export const openQuestionFor = (sessionId: string) => {
    const session = sessions.get(sessionId);
    const game = session?.nick ? games.get(session.pin) : null;
    if (!session?.nick || !game || game.ended || !game.host || !isOpen(game.current) || game.current.pausedAt) {
        return null;
    }
    return {pin: session.pin, nick: session.nick, host: game.host, current: game.current};
};

/**
 * Stops the clock of the open question; answers wait until it goes on. Returns the question if it
 * was paused now, null otherwise.
 */
export const pauseQuestion = (pin: string) => changeOpenQuestion(pin, (current) => current.pausedAt ? null : {
    ...current, pausedAt: Date.now()
});

/** Lets the clock of a paused question go on from where it stopped. Returns it, or null. */
export const resumeQuestion = (pin: string) => changeOpenQuestion(pin, (current) => current.pausedAt ? {
    ...current, startedAt: current.startedAt + Date.now() - current.pausedAt, pausedAt: null
} : null);

/**
 * Closes the current question, keeping how everyone did ({nick: {points, total, place}}) for players
 * who reconnect. Returns it, with its correct answer.
 */
export const endQuestion = (
    pin: string, correctAnswer: string | null, results: Record<string, QuestionResult> | undefined
) => modifyGame(pin, (existing) => {
    if (!existing || existing.ended || !existing.current) {
        return existing;
    }
    return {...existing, current: {...existing.current, correctAnswer, pausedAt: null, results: results ?? null}};
})?.current;

/**
 * Ends the game; its final scores stay available a while for players who reconnect.
 * Returns its game id the first time, null if it had already ended.
 */
export const end = (pin: string, scores: Scores) => {
    let gameId = null as string | null;
    modifyGame(pin, (existing) => {
        gameId = existing && !existing.ended ? existing.gameId : null;
        if (!gameId) {
            return existing;
        }
        return {...existing!, host: null, current: null, ended: true, scores}; // a game id means a game
    }, ENDED_TTL_SECONDS);
    return gameId;
};

/**
 * Forgets a closed websocket session. A host's game keeps running so it can reconnect;
 * players stay registered so they can rejoin with their nick. Returns the session's pin.
 */
export const leave = (sessionId: string) => {
    const session = sessions.get(sessionId);
    if (!session) {
        return null;
    }
    if (session.remote) {
        sessions.delete(sessionId);
        modifyGame(session.pin, (existing) => existing && {...existing, remotes: Math.max(0, (existing.remotes ?? 1) - 1)});
    } else if (session.host) {
        sessions.delete(sessionId);
        modifyGame(session.pin, (existing) => {
            if (!existing || existing.ended || existing.host !== sessionId) {
                return existing;
            }
            return {...existing, host: null};
        });
    }
    return session.pin;
};

/** Remote controls connected to the game. */
export const remoteCount = (pin: string) => games.get(pin)?.remotes ?? 0;

/** Compares keys or PINs in the same time however much of them matches. A missing one matches none. */
const sameKey = (expected: string | null | undefined, given: string | null) => {
    if (!expected || !given || expected.length !== given.length) {
        return false;
    }
    let difference = 0;
    for (let i = 0; i < expected.length; i++) {
        difference |= expected.charCodeAt(i) ^ given.charCodeAt(i);
    }
    return difference === 0;
};

const isOpen = (current: CurrentQuestion | null | undefined): current is CurrentQuestion =>
    !!current && current.correctAnswer === null;

/** Changes the open question with func, which returns the changed question or null for no change. */
const changeOpenQuestion = (pin: string, func: (current: CurrentQuestion) => CurrentQuestion | null) => {
    let changed = null as CurrentQuestion | null;
    modifyGame(pin, (existing) => {
        changed = existing && !existing.ended && isOpen(existing.current) ? func(existing.current) : null;
        return changed ? {...existing!, current: changed} : existing; // a change means a game
    });
    return changed;
};

// Shared values must not be changed in place: modifiers always return new objects.
// An ended game keeps its short expiry when it is touched again.
const modifyGame = (pin: string, func: (existing: Game | null) => Game | null, ttlSeconds?: number) => games.modify({
    key: pin,
    func,
    ttlSeconds: ttlSeconds || (games.get(pin)?.ended ? ENDED_TTL_SECONDS : TTL_SECONDS)
});

const setSession = (sessionId: string, value: Session) => sessions.set({key: sessionId, value, ttlSeconds: TTL_SECONDS});
