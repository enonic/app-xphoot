// Running games, kept in lib-grid shared maps: visible to every script context and cluster node.
// Entries expire on their own, so games that are never finished are cleaned up too.

var gridLib = require('/lib/xp/grid');

// pin -> {
//   gameId,
//   master: master session id, or null while it reconnects,
//   nicks: [nick],
//   current: {number, question, startedAt, correctAnswer (null while open)} or null,
//   ended: true and scores: {nick: score} once the quiz is over
// }
var games = gridLib.getMap(app.name + '.games');
// websocket session id -> {pin, master: true} or {pin, nick}
var sessions = gridLib.getMap(app.name + '.sessions');

// Longest a game can sit idle; every change refreshes it
var TTL_SECONDS = 6 * 60 * 60;
// How long the final scores stay available to players who reconnect
var ENDED_TTL_SECONDS = 10 * 60;

/** Starts a game on a new pin for the master session and returns the pin. */
exports.create = function (masterId, gameId) {
    var pin, game;
    do {
        pin = String(Math.floor(Math.random() * 90000) + 10000);
        game = modifyGame(pin, function (existing) {
            return existing || {gameId: gameId, master: masterId, nicks: [], current: null};
        });
    } while (game.master !== masterId);
    setSession(masterId, {pin: pin, master: true});
    return pin;
};

/** Lets a master take over its running game again, e.g. after a reload. Returns false if the game is gone. */
exports.reconnectMaster = function (pin, masterId, gameId) {
    var game = modifyGame(pin, function (existing) {
        if (!existing || existing.ended || existing.gameId !== gameId) {
            return existing;
        }
        return copy(existing, {master: masterId});
    });
    if (!game || game.master !== masterId) {
        return false;
    }
    setSession(masterId, {pin: pin, master: true});
    return true;
};

/**
 * Adds a player to a game. A player rejoining with its previous session keeps its nick,
 * also after the game has ended. Returns {nick, reconnect, game} or {error: 'wrongPin' | 'wrongNick'}.
 */
exports.addPlayer = function (pin, playerId, nick, previousId) {
    var previous = previousId ? sessions.get(previousId) : null;
    var reconnect = !!(previous && previous.pin === pin && previous.nick);
    if (reconnect) {
        nick = previous.nick;
    }

    var error = null;
    var game = modifyGame(pin, function (existing) {
        error = null;
        if (!existing) {
            error = 'wrongPin';
            return null;
        }
        if (existing.ended) {
            error = reconnect ? null : 'wrongPin';
            return existing;
        }
        if (existing.nicks.indexOf(nick) !== -1) {
            error = reconnect ? null : 'wrongNick';
            return existing;
        }
        return copy(existing, {nicks: existing.nicks.concat([nick])});
    });

    if (error) {
        return {error: error};
    }
    if (reconnect) {
        sessions.delete(previousId);
    }
    setSession(playerId, {pin: pin, nick: nick});
    return {nick: nick, reconnect: reconnect, game: game};
};

/** Session id of the game's master, or null while it is away or the game has ended. */
exports.getMaster = function (pin) {
    var game = games.get(pin);
    return game && !game.ended && game.master || null;
};

exports.hasPlayer = function (pin, nick) {
    var game = games.get(pin);
    return !!game && game.nicks.indexOf(nick) !== -1;
};

/**
 * Remembers the question being asked, so players who (re)connect late still get it. The master numbers
 * its questions; without a number the next one is used. Returns the question, numbered.
 */
exports.beginQuestion = function (pin, question, number) {
    var game = modifyGame(pin, function (existing) {
        if (!existing || existing.ended) {
            return existing;
        }
        return copy(existing, {
            current: {
                number: number || (existing.current ? existing.current.number : 0) + 1,
                question: question,
                startedAt: Date.now(),
                correctAnswer: null
            }
        });
    });
    return game && game.current;
};

/**
 * Where an answer from a player session goes: {pin, nick, master, current} while its game has an open
 * question and its master is connected, otherwise null.
 */
exports.openQuestionFor = function (sessionId) {
    var session = sessions.get(sessionId);
    var game = session && session.nick ? games.get(session.pin) : null;
    if (!game || game.ended || !game.master || !game.current || game.current.correctAnswer !== null) {
        return null;
    }
    return {pin: session.pin, nick: session.nick, master: game.master, current: game.current};
};

/** Closes the current question. Returns it, with its correct answer. */
exports.endQuestion = function (pin, correctAnswer) {
    var game = modifyGame(pin, function (existing) {
        if (!existing || existing.ended || !existing.current) {
            return existing;
        }
        return copy(existing, {current: copy(existing.current, {correctAnswer: correctAnswer})});
    });
    return game && game.current;
};

/**
 * Ends the game; its final scores stay available a while for players who reconnect.
 * Returns its game id the first time, null if it had already ended.
 */
exports.end = function (pin, scores) {
    var gameId = null;
    modifyGame(pin, function (existing) {
        gameId = existing && !existing.ended ? existing.gameId : null;
        if (!gameId) {
            return existing;
        }
        return copy(existing, {master: null, current: null, ended: true, scores: scores});
    }, ENDED_TTL_SECONDS);
    return gameId;
};

/**
 * Forgets a closed websocket session. A master's game keeps running so it can reconnect;
 * players stay registered so they can rejoin with their nick. Returns the session's pin.
 */
exports.leave = function (sessionId) {
    var session = sessions.get(sessionId);
    if (!session) {
        return null;
    }
    if (session.master) {
        sessions.delete(sessionId);
        modifyGame(session.pin, function (existing) {
            if (!existing || existing.ended || existing.master !== sessionId) {
                return existing;
            }
            return copy(existing, {master: null});
        });
    }
    return session.pin;
};

// Shared values must not be changed in place: modifiers always return new objects.
// An ended game keeps its short expiry when it is touched again.
function modifyGame(pin, func, ttlSeconds) {
    if (!ttlSeconds) {
        var game = games.get(pin);
        ttlSeconds = game && game.ended ? ENDED_TTL_SECONDS : TTL_SECONDS;
    }
    return games.modify({key: pin, func: func, ttlSeconds: ttlSeconds});
}

function copy(object, changes) {
    var result = {};
    Object.keys(object).forEach(function (key) {
        result[key] = object[key];
    });
    Object.keys(changes).forEach(function (key) {
        result[key] = changes[key];
    });
    return result;
}

function setSession(sessionId, value) {
    sessions.set({key: sessionId, value: value, ttlSeconds: TTL_SECONDS});
}
