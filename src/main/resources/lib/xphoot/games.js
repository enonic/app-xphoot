// Running games, kept in lib-grid shared maps: visible to every script context and cluster node.
// Entries expire on their own, so games that are never finished are cleaned up too.

var gridLib = require('/lib/xp/grid');

// pin -> {gameId, master: master session id or null while it reconnects, nicks: [nick]}
var games = gridLib.getMap(app.name + '.games');
// websocket session id -> {pin, master: true} or {pin, nick}
var sessions = gridLib.getMap(app.name + '.sessions');

// Longest a game can sit idle; every join refreshes it
var TTL_SECONDS = 6 * 60 * 60;

/** Starts a game on a new pin for the master session and returns the pin. */
exports.create = function (masterId, gameId) {
    var pin, game;
    do {
        pin = String(Math.floor(Math.random() * 90000) + 10000);
        game = modifyGame(pin, function (existing) {
            return existing || {gameId: gameId, master: masterId, nicks: []};
        });
    } while (game.master !== masterId);
    setSession(masterId, {pin: pin, master: true});
    return pin;
};

/** Lets a master take over its running game again, e.g. after a reload. Returns false if the game is gone. */
exports.reconnectMaster = function (pin, masterId, gameId) {
    var game = modifyGame(pin, function (existing) {
        if (!existing || existing.gameId !== gameId) {
            return existing;
        }
        return {gameId: existing.gameId, master: masterId, nicks: existing.nicks};
    });
    if (!game || game.master !== masterId) {
        return false;
    }
    setSession(masterId, {pin: pin, master: true});
    return true;
};

/**
 * Adds a player to a game. A player rejoining with its previous session keeps its nick.
 * Returns {nick, reconnect} or {error: 'wrongPin' | 'wrongNick'}.
 */
exports.addPlayer = function (pin, playerId, nick, previousId) {
    var previous = previousId ? sessions.get(previousId) : null;
    var reconnect = !!(previous && previous.pin === pin && previous.nick);
    if (reconnect) {
        nick = previous.nick;
    }

    var nickTaken = false;
    var game = modifyGame(pin, function (existing) {
        nickTaken = false;
        if (!existing) {
            return null;
        }
        if (existing.nicks.indexOf(nick) !== -1) {
            nickTaken = !reconnect;
            return existing;
        }
        return {gameId: existing.gameId, master: existing.master, nicks: existing.nicks.concat([nick])};
    });

    if (!game) {
        return {error: 'wrongPin'};
    }
    if (nickTaken) {
        return {error: 'wrongNick'};
    }
    if (reconnect) {
        sessions.delete(previousId);
    }
    setSession(playerId, {pin: pin, nick: nick});
    return {nick: nick, reconnect: reconnect};
};

exports.exists = function (pin) {
    return !!games.get(pin);
};

/** Session id of the game's master, or null while it is away. */
exports.getMaster = function (pin) {
    var game = games.get(pin);
    return game && game.master || null;
};

exports.hasPlayer = function (pin, nick) {
    var game = games.get(pin);
    return !!game && game.nicks.indexOf(nick) !== -1;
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
            if (!existing || existing.master !== sessionId) {
                return existing;
            }
            return {gameId: existing.gameId, master: null, nicks: existing.nicks};
        });
    }
    return session.pin;
};

/** Ends the game. Returns its game id the first time, null if it had already ended. */
exports.end = function (pin) {
    var gameId = null;
    modifyGame(pin, function (existing) {
        gameId = existing ? existing.gameId : null;
        return null; // removes the game
    });
    return gameId;
};

// Shared values must not be changed in place: modifiers always return new objects
function modifyGame(pin, func) {
    return games.modify({key: pin, func: func, ttlSeconds: TTL_SECONDS});
}

function setSession(sessionId, value) {
    sessions.set({key: sessionId, value: value, ttlSeconds: TTL_SECONDS});
}
