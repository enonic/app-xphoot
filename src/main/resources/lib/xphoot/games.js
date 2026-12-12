// Running games, kept in lib-grid shared maps: visible to every script context and cluster node.
// Entries expire on their own, so games that are never finished are cleaned up too.

const gridLib = require('/lib/xp/grid');
const nickLib = require('/lib/xphoot/nick');

// pin -> {
//   gameId,
//   host: host session id, or null while it reconnects,
//   nicks: [nick],
//   ids: {nick: player session id}, so the host can remove a player,
//   current: {number, question, startedAt, pausedAt (while paused), correctAnswer (null while open),
//             results (once closed)} or null,
//   ended: true and scores: {nick: score} once the quiz is over
// }
const games = gridLib.getMap(`${app.name}.games`);
// websocket session id -> {pin, host: true}, {pin, nick} or {pin, removed: true}
const sessions = gridLib.getMap(`${app.name}.sessions`);

// Longest a game can sit idle; every change refreshes it
const TTL_SECONDS = 6 * 60 * 60;
// How long the final scores stay available to players who reconnect
const ENDED_TTL_SECONDS = 10 * 60;

/** Starts a game on a new pin for the host session and returns the pin. */
exports.create = (hostId, gameId) => {
    let pin, game;
    do {
        pin = String(Math.floor(Math.random() * 90000) + 10000);
        game = modifyGame(pin, (existing) => existing || {gameId, host: hostId, nicks: [], ids: {}, current: null});
    } while (game.host !== hostId);
    setSession(hostId, {pin, host: true});
    return pin;
};

/** Lets a host take over its running game again, e.g. after a reload. Returns false if the game is gone. */
exports.reconnectHost = (pin, hostId, gameId) => {
    const game = modifyGame(pin, (existing) => {
        if (!existing || existing.ended || existing.gameId !== gameId) {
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

/**
 * Adds a player to a game. A player rejoining with its previous session keeps its nick,
 * also after the game has ended. A player the host removed cannot rejoin with its previous session.
 * Returns {nick, reconnect, game} or {error: 'wrongPin' | 'wrongNick' | 'removed'}.
 */
exports.addPlayer = (pin, playerId, nick, previousId) => {
    const previous = previousId ? sessions.get(previousId) : null;
    if (previous?.pin === pin && previous.removed) {
        return {error: 'removed'};
    }
    const reconnect = !!(previous?.pin === pin && previous.nick);
    if (reconnect) {
        nick = previous.nick;
    }

    let error = null;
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
        if (existing.nicks.includes(nick) || (!reconnect && existing.nicks.some((n) => nickLib.key(n) === nickLib.key(nick)))) {
            error = reconnect ? null : 'wrongNick';
            return error ? existing : {...existing, ids};
        }
        return {...existing, nicks: [...existing.nicks, nick], ids};
    });

    if (error) {
        return {error};
    }
    if (reconnect) {
        sessions.delete(previousId);
    }
    setSession(playerId, {pin, nick});
    return {nick, reconnect, game};
};

/**
 * Removes a player from a game that has not started yet. The removed session cannot rejoin as that
 * player, but the nick is free again. Returns {sessionId} (null if not known), or null if nothing was removed.
 */
exports.removePlayer = (pin, nick) => {
    let removed = null;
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
exports.getHost = (pin) => {
    const game = games.get(pin);
    return (game && !game.ended && game.host) || null;
};

/** Nicks of everyone who joined the game, also players who left. */
exports.getNicks = (pin) => games.get(pin)?.nicks ?? [];

/**
 * Remembers the question being asked, so players who (re)connect late still get it. The host numbers
 * its questions; without a number the next one is used. Returns the question, numbered.
 */
exports.beginQuestion = (pin, question, number) => modifyGame(pin, (existing) => {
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
exports.openQuestionFor = (sessionId) => {
    const session = sessions.get(sessionId);
    const game = session?.nick ? games.get(session.pin) : null;
    if (!game || game.ended || !game.host || !isOpen(game.current) || game.current.pausedAt) {
        return null;
    }
    return {pin: session.pin, nick: session.nick, host: game.host, current: game.current};
};

/**
 * Stops the clock of the open question; answers wait until it goes on. Returns the question if it
 * was paused now, null otherwise.
 */
exports.pauseQuestion = (pin) => changeOpenQuestion(pin, (current) => current.pausedAt ? null : {
    ...current, pausedAt: Date.now()
});

/** Lets the clock of a paused question go on from where it stopped. Returns it, or null. */
exports.resumeQuestion = (pin) => changeOpenQuestion(pin, (current) => current.pausedAt ? {
    ...current, startedAt: current.startedAt + Date.now() - current.pausedAt, pausedAt: null
} : null);

/**
 * Closes the current question, keeping how everyone did ({nick: {points, total, place}}) for players
 * who reconnect. Returns it, with its correct answer.
 */
exports.endQuestion = (pin, correctAnswer, results) => modifyGame(pin, (existing) => {
    if (!existing || existing.ended || !existing.current) {
        return existing;
    }
    return {...existing, current: {...existing.current, correctAnswer, pausedAt: null, results: results ?? null}};
})?.current;

/**
 * Ends the game; its final scores stay available a while for players who reconnect.
 * Returns its game id the first time, null if it had already ended.
 */
exports.end = (pin, scores) => {
    let gameId = null;
    modifyGame(pin, (existing) => {
        gameId = existing && !existing.ended ? existing.gameId : null;
        if (!gameId) {
            return existing;
        }
        return {...existing, host: null, current: null, ended: true, scores};
    }, ENDED_TTL_SECONDS);
    return gameId;
};

/**
 * Forgets a closed websocket session. A host's game keeps running so it can reconnect;
 * players stay registered so they can rejoin with their nick. Returns the session's pin.
 */
exports.leave = (sessionId) => {
    const session = sessions.get(sessionId);
    if (!session) {
        return null;
    }
    if (session.host) {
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

const isOpen = (current) => !!current && current.correctAnswer === null;

/** Changes the open question with func, which returns the changed question or null for no change. */
const changeOpenQuestion = (pin, func) => {
    let changed = null;
    modifyGame(pin, (existing) => {
        changed = existing && !existing.ended && isOpen(existing.current) ? func(existing.current) : null;
        return changed ? {...existing, current: changed} : existing;
    });
    return changed;
};

// Shared values must not be changed in place: modifiers always return new objects.
// An ended game keeps its short expiry when it is touched again.
const modifyGame = (pin, func, ttlSeconds) => games.modify({
    key: pin,
    func,
    ttlSeconds: ttlSeconds || (games.get(pin)?.ended ? ENDED_TTL_SECONDS : TTL_SECONDS)
});

const setSession = (sessionId, value) => sessions.set({key: sessionId, value, ttlSeconds: TTL_SECONDS});
