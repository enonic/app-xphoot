// Running games, kept in lib-grid shared maps: visible to every script context and cluster node. Every
// change is made under the map's lock, so two nodes cannot change a game at once. Entries expire on their
// own, so games that are never finished are cleaned up too. The rules of the game are in play.ts.

import {getMap} from '/lib/xp/grid';
import {key} from '/lib/xphoot/nick';
import {newGame, type Game} from '/lib/xphoot/play';

/**
 * A websocket session: a player {pin, nick}, a removed player {pin, removed: true}, the remote control
 * {pin, remote: true} or a big screen {pin, screen: true}.
 */
interface Session {
    pin: string;
    nick?: string;
    removed?: true;
    /** A player's session that a reconnect replaced: the session that did */
    replacedBy?: string;
    remote?: true;
    screen?: true;
}

export type AddPlayerResult =
    | {nick: string; reconnect: boolean; game: Game; error?: undefined}
    | {error: 'wrongPin' | 'wrongNick' | 'removed'};

export type AddRemoteResult =
    | {game: Game; previous: string | null; error?: undefined}
    | {error: 'wrongPin' | 'wrongHostPin' | 'locked'};

// pin -> game
const games = getMap<Record<string, Game>>(`${app.name}.games`);
// big screen code -> pin
const screens = getMap<Record<string, string>>(`${app.name}.screens`);
// websocket session id -> session
const sessions = getMap<Record<string, Session>>(`${app.name}.sessions`);

// Longest a game can sit idle; every change refreshes it
const TTL_SECONDS = 6 * 60 * 60;
// How long a game that is over stays: its final standings, for big screens and players who reconnect
const ENDED_TTL_SECONDS = 10 * 60;
// Wrong start PINs a site takes (see checkStartPin), and for how long it then starts no game
const MAX_START_PIN_TRIES = 10;
const START_PIN_LOCK_SECONDS = 10 * 60;
// site -> wrong start PINs in a row, until START_PIN_LOCK_SECONDS after the last
const startPinTries = getMap<Record<string, number>>(`${app.name}.startPinTries`);

/**
 * Whether a remote control may start a game on a site that sets a start PIN (site config): upper and
 * lower case are the same. After 10 wrong ones in a row, the site starts no game for 10 minutes, so a
 * short PIN cannot be guessed by trying them all.
 */
export const checkStartPin = (site: string, expected: string, given: string | null): 'ok' | 'wrong' | 'locked' => {
    if ((startPinTries.get(site) ?? 0) >= MAX_START_PIN_TRIES) {
        return 'locked';
    }
    if (sameKey(expected.toLowerCase(), given?.toLowerCase() ?? null)) {
        startPinTries.delete(site);
        return 'ok';
    }
    startPinTries.modify({key: site, func: (tries) => (tries ?? 0) + 1, ttlSeconds: START_PIN_LOCK_SECONDS});
    return 'wrong';
};

// Holds a big screen code while its game is made: no PIN looks like it
const RESERVED = '-';

// Wrong host PINs a game takes from remote controls, so a short PIN cannot be guessed by trying them all
const MAX_PIN_TRIES = 10;

/**
 * Starts a game for the remote control that asked for it, on a new pin, with the given big screen code.
 * Returns the pin, or null if another game has the code.
 */
export const create = (remoteId: string, fields: Pick<Game, 'gameId' | 'repository' | 'name' | 'questions' | 'hostPin' | 'screen'>) => {
    let taken = false;
    screens.modify({
        key: fields.screen,
        func: (existing) => {
            taken = !!existing;
            return existing || RESERVED;
        },
        ttlSeconds: TTL_SECONDS
    });
    if (taken) {
        return null;
    }
    const game = newGame({...fields, hostPin: fields.hostPin.toLowerCase(), remote: remoteId}, Date.now());
    let pin: string, created: boolean;
    do {
        pin = String(Math.floor(Math.random() * 90000) + 10000);
        created = false;
        modifyGame(pin, (existing) => {
            created = !existing;
            return existing || game;
        });
    } while (!created);
    screens.set({key: fields.screen, value: pin, ttlSeconds: TTL_SECONDS});
    setSession(remoteId, {pin, remote: true});
    return pin;
};

/** The game, or null. */
export const getGame = (pin: string) => games.get(pin) ?? null;

/**
 * Applies a rule of the game (see play.ts) to the game under the lock. The rule returns the changed
 * game, or null for no change. Returns the game before and after, or null if nothing changed.
 */
export const change = (pin: string, rule: (game: Game, now: number) => Game | null) => {
    let before = null as Game | null;
    let after = null as Game | null;
    const stored = modifyGame(pin, (existing) => {
        before = existing;
        after = existing ? rule(existing, Date.now()) : null;
        return after ?? existing;
    });
    if (!before || !after || !stored) {
        return null;
    }
    // as stored: with its revision
    const changed = {before: before as Game, after: stored};
    if (changed.after.ended && !changed.before.ended) {
        // the game is over: it stays a short while
        games.modify({key: pin, func: (existing) => existing, ttlSeconds: ENDED_TTL_SECONDS});
    }
    return changed;
};

/**
 * Makes a session the game's remote control, if it has the PIN the host picked, in any case. A game has
 * one remote control: the new one takes over, and previous names the one before, if any. After
 * MAX_PIN_TRIES wrong PINs, the game takes no more remote controls.
 */
export const addRemote = (pin: string, remoteId: string, hostPin: string | null): AddRemoteResult => {
    let error = null as 'wrongPin' | 'wrongHostPin' | 'locked' | null;
    let previous = null as string | null;
    const game = modifyGame(pin, (existing) => {
        error = null;
        previous = null;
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
        previous = existing.remote !== remoteId ? existing.remote : null;
        return {...existing, remote: remoteId};
    });
    if (error) {
        return {error};
    }
    setSession(remoteId, {pin, remote: true});
    if (previous) {
        sessions.delete(previous);
    }
    return {game: game!, previous}; // no error: there is a game
};

/** The PIN of the game a big screen code shows, while the game is in its lobby; null otherwise. */
export const lobbyPin = (code: string) => {
    const pin = screens.get(code);
    const game = pin && pin !== RESERVED ? getGame(pin) : null;
    return game?.screen === code && !game.ended && game.step.phase === 'lobby' ? pin! : null;
};

/** Adds a big screen to the game of a screen code. Returns {pin, game}, or null if there is no such game. */
export const addScreen = (code: string, screenId: string) => {
    const pin = screens.get(code);
    if (!pin || pin === RESERVED) {
        return null;
    }
    const game = modifyGame(pin, (existing) => (existing?.screen === code ? {...existing, screens: existing.screens + 1} : existing));
    if (game?.screen !== code) {
        return null;
    }
    setSession(screenId, {pin, screen: true});
    return {pin, game};
};

/** The session's game and role, or null. */
export const getSession = (sessionId: string) => sessions.get(sessionId) ?? null;

/**
 * Adds a player to a game. A player rejoining with its previous session keeps its nick, also after the
 * game is over. A player the host removed cannot rejoin with its previous session.
 *
 * The previous session is the player's current one, or the one that current session replaced: a phone that
 * lost the reply to its reconnect does not know its new session, and tries again with the one before.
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
    let error = null as 'wrongPin' | 'wrongNick' | 'removed' | null;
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
        if (reconnect) {
            const current = Object.hasOwn(existing.ids, nick) ? existing.ids[nick] : undefined;
            if (!current || (current !== previousId && current !== previous!.replacedBy)) {
                // removed by the host, or an older session than the phone has had since
                error = existing.nicks.includes(nick) ? 'wrongNick' : 'removed';
                return existing;
            }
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
        // kept, so the phone can try again if the reply to this reconnect does not reach it
        setSession(previousId!, {...previous!, replacedBy: playerId});
    }
    setSession(playerId, {pin, nick});
    return {nick, reconnect, game: game!}; // no error: there is a game
};

/**
 * Removes a player from a game that has not started yet. The removed session cannot rejoin as that
 * player, but the nick is free again. Returns the game and the player's session id (null if not
 * known), or null if nothing was removed.
 */
export const removePlayer = (pin: string, nick: string) => {
    let removed = null as string | null;
    const changed = change(pin, (existing) => {
        if (existing.step.phase !== 'lobby' || !existing.nicks.includes(nick)) {
            return null;
        }
        const {[nick]: sessionId, ...ids} = existing.ids;
        removed = sessionId ?? null;
        return {...existing, nicks: existing.nicks.filter((n) => n !== nick), ids};
    });
    if (!changed) {
        return null;
    }
    if (removed) {
        setSession(removed, {pin, removed: true});
    }
    return {game: changed.after, sessionId: removed as string | null};
};

/**
 * Forgets a closed websocket session. Players stay in the game so they can rejoin with their nick; the
 * game goes on without its remote control or big screens until they are back. Returns the session and
 * the game, or null.
 */
export const leave = (sessionId: string) => {
    const session = sessions.get(sessionId);
    if (!session) {
        return null;
    }
    let game: Game | null = null;
    if (session.remote) {
        sessions.delete(sessionId);
        game = modifyGame(session.pin, (existing) => (existing?.remote === sessionId ? {...existing, remote: null} : existing));
    } else if (session.screen) {
        sessions.delete(sessionId);
        game = modifyGame(session.pin, (existing) => existing && {...existing, screens: Math.max(0, existing.screens - 1)});
    } else {
        game = games.get(session.pin) ?? null;
    }
    return {session, game};
};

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

// Shared values must not be changed in place: modifiers always return new objects. Every change counts
// up the game's revision, under the lock.
// A game that is over keeps its short expiry when it is touched again.
const modifyGame = (pin: string, func: (existing: Game | null) => Game | null) => games.modify({
    key: pin,
    func: (existing) => {
        const result = func(existing);
        return result && result !== existing ? {...result, revision: (existing?.revision ?? result.revision ?? 0) + 1} : result;
    },
    ttlSeconds: games.get(pin)?.ended ? ENDED_TTL_SECONDS : TTL_SECONDS
});

const setSession = (sessionId: string, value: Session) => sessions.set({key: sessionId, value, ttlSeconds: TTL_SECONDS});
