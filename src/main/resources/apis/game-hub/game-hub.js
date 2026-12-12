var webSocketLib = require('/lib/xp/websocket');
var contentLib = require('/lib/xp/content');
var contextLib = require('/lib/xp/context');
var gridLib = require('/lib/xp/grid');
var games = require('/lib/xphoot/games');
var http = require('/lib/xphoot/http');
var siteLib = require('/lib/xphoot/site');

// Messages the master sends to drive the game; forwarded to everyone in the game
var MASTER_ACTIONS = ['questBegin', 'questEnd', 'showScores', 'quizEnd'];

var ANSWERS = ['red', 'blue', 'green', 'yellow'];

// Wrong host PINs allowed from one address before it has to wait
var HOST_PIN_ATTEMPTS = 10;
var HOST_PIN_LOCK_SECONDS = 10 * 60;
var hostPinFailures = gridLib.getMap(app.name + '.hostPinFailures');

// Highest score a player can get for one question (see calculateScore in xphoot-master.js)
var MAX_QUESTION_SCORE = 1000;

// How much less time than the server measured a player may report for an answer:
// the question reaches phones a little after it starts on the server
var LATENCY_ALLOWANCE_MS = 3000;

/**
 * Opens the game websocket. The repository and branch of the request (the site's project) are kept
 * with the connection, since websocket events run without a request context, and so is the site's
 * host PIN. The data stays on the server.
 */
exports.get = function (req) {
    if (!req.webSocket) {
        return http.error(404);
    }

    var context = contextLib.get();
    var siteConfig = siteLib.getSiteConfig() || {};
    return {
        webSocket: {
            data: {
                repository: context.repository,
                branch: context.branch,
                hostPin: siteConfig.hostPin ? String(siteConfig.hostPin).trim() : '',
                address: req.remoteAddress || ''
            },
            subProtocols: ['game']
        }
    };
};

exports.webSocketEvent = function (event) {
    if (event.type === 'message') {
        handleMessage(event);
    } else if (event.type === 'close') {
        leave(event);
    }
};

function handleMessage(event) {
    var message;
    try {
        message = JSON.parse(event.message);
    } catch (e) {
        return;
    }

    switch (message.action) {
    case 'join':
        if (message.role === 'master') {
            joinMaster(event, message);
        } else if (message.role === 'player') {
            joinPlayer(event, message);
        }
        return;
    case 'playerAnswer':
        playerAnswer(event, message);
        return;
    case 'ping':
        // lets clients find out that a connection silently died, e.g. while a phone slept
        sendToClient(getId(event), {action: 'pong'});
        return;
    default:
        if (MASTER_ACTIONS.indexOf(message.action) !== -1) {
            fromMaster(event, message);
        }
    }
}

function joinMaster(event, message) {
    var sessionId = getId(event);
    var hostPinError = checkHostPin(event, message.hostPin);
    if (hostPinError) {
        sendToClient(sessionId, {action: 'joinAck', error: hostPinError, errorType: 'wrongHostPin'});
        return;
    }
    var game = fetchGame(event, toKey(message.gameId));
    if (!game) {
        sendToClient(sessionId, {action: 'joinAck', error: 'Game not found'});
        return;
    }

    // a pin means the master is reconnecting to its running game
    var pin = toKey(message.pin);
    if (!pin || !games.reconnectMaster(pin, sessionId, game.id)) {
        pin = games.create(sessionId, game.id);
    }
    webSocketLib.addToGroup(pin, sessionId);
    sendToClient(sessionId, {action: 'joinAck', pin: pin, game: game});
}

/**
 * Hosts see every answer, so when the site has a host PIN, every master join needs it, also the rejoin
 * after a lost connection. Returns an error message, or null when the master may join.
 */
function checkHostPin(event, hostPin) {
    var expected = event.data.hostPin;
    if (!expected) {
        return null;
    }
    var key = event.data.address || 'unknown';
    var failures = hostPinFailures.get(key) || 0;
    if (failures >= HOST_PIN_ATTEMPTS) {
        return 'Too many wrong host PINs. Try again in a few minutes.';
    }
    if (String(hostPin || '').trim() === expected) {
        return null;
    }
    hostPinFailures.modify({
        key: key,
        ttlSeconds: HOST_PIN_LOCK_SECONDS,
        func: function (count) {
            return (count || 0) + 1;
        }
    });
    return hostPin ? 'Wrong host PIN.' : 'Enter the host PIN.';
}

function joinPlayer(event, message) {
    var sessionId = getId(event);
    var pin = toKey(message.pin);
    var nick = String(message.nick || '').trim().substring(0, 20);

    if (!pin) {
        sendToClient(sessionId, {action: 'joinAck', error: 'Game pin is required', errorType: 'wrongPin'});
        return;
    }
    if (!nick) {
        sendToClient(sessionId, {action: 'joinAck', error: 'Nick is required', errorType: 'wrongNick'});
        return;
    }

    var player = games.addPlayer(pin, sessionId, nick, toKey(message.reconnectId));
    if (player.error === 'wrongPin') {
        sendToClient(sessionId, {action: 'joinAck', error: 'Game with pin [' + pin + '] not found', errorType: 'wrongPin'});
        return;
    }
    if (player.error) {
        sendToClient(sessionId, {
            action: 'joinAck',
            error: "The nick '" + nick + "' is already in use for this game", errorType: 'wrongNick'
        });
        return;
    }

    webSocketLib.addToGroup(pin, sessionId);
    sendToClient(sessionId, {action: 'joinAck', pin: pin, nick: player.nick, sessionId: sessionId});
    if (!player.reconnect) {
        sendToClient(games.getMaster(pin), {action: 'playerJoined', pin: pin, nick: player.nick});
    }
    catchUp(sessionId, pin, player);
}

/**
 * Sends a player what it missed while away (phones drop the connection when the screen locks):
 * the open question, with the time already gone, or the last result or the final scores.
 */
function catchUp(sessionId, pin, player) {
    var game = player.game;
    var current = game.current;
    if (game.ended) {
        sendToClient(sessionId, {action: 'quizEnd', pin: pin, scores: game.scores});
    } else if (current && current.correctAnswer === null) {
        sendToClient(sessionId, {
            action: 'questBegin', pin: pin, number: current.number, question: current.question,
            elapsed: Math.max(0, Date.now() - current.startedAt)
        });
    } else if (current && player.reconnect) {
        sendToClient(sessionId, {action: 'questEnd', pin: pin, number: current.number, correctAnswer: current.correctAnswer});
    }
}

/**
 * Passes an answer on to the master. Who answered and to which question come from the server, not from
 * the message, so a player can only answer for itself. The time the phone reports is kept within what
 * the server measured, so it cannot be faked much.
 */
function playerAnswer(event, message) {
    var open = games.openQuestionFor(getId(event));
    var answer = String(message.answer);
    if (!open || ANSWERS.indexOf(answer) === -1 || !open.current.question[answer]) {
        return;
    }
    var elapsed = Math.max(0, Date.now() - open.current.startedAt);
    var reported = Number(message.timeUsed);
    var timeUsed = isFinite(reported) ? Math.min(elapsed, Math.max(reported, elapsed - LATENCY_ALLOWANCE_MS)) : elapsed;

    sendToClient(open.master, {
        action: 'playerAnswer', pin: open.pin, nick: open.nick, number: open.current.number,
        answer: answer, timeUsed: Math.round(timeUsed)
    });
}

/** Forwards game-driving messages to everyone in the game, but only when they come from its master. */
function fromMaster(event, message) {
    var pin = toKey(message.pin);
    if (!pin || games.getMaster(pin) !== getId(event)) {
        return;
    }

    var current;
    if (message.action === 'questBegin') {
        current = games.beginQuestion(pin, message.question, toQuestionNumber(message.number));
        message.number = current && current.number;
    } else if (message.action === 'questEnd') {
        current = games.endQuestion(pin, toKey(message.correctAnswer));
        message.number = current && current.number;
    }
    if (message.action !== 'quizEnd') {
        webSocketLib.sendToGroup(pin, JSON.stringify(message));
        return;
    }

    // Validate scores against the joined players, then end the game and save the results
    var players = validScores(pin, message.scores);
    var scores = toScoreMap(players);
    webSocketLib.sendToGroup(pin, JSON.stringify({action: 'quizEnd', pin: pin, scores: scores}));

    var gameId = games.end(pin, scores);
    if (gameId) {
        saveResults(event, gameId, players);
    }
}

function leave(event) {
    var id = getId(event);
    var pin = games.leave(id);
    if (pin) {
        webSocketLib.removeFromGroup(pin, id);
    }
}

// RESULTS

/** Scores of players registered in the game, as [{nick, score}], highest first. */
function validScores(pin, scores) {
    var players = [];
    if (!scores || typeof scores !== 'object') {
        return players;
    }
    Object.keys(scores).forEach(function (nick) {
        var score = Number(scores[nick]);
        if (games.hasPlayer(pin, nick) && isFinite(score) && score >= 0) {
            players.push({nick: nick, score: Math.round(score)});
        }
    });
    return players.sort(function (a, b) {
        return b.score - a.score;
    });
}

function toScoreMap(players) {
    var map = {};
    players.forEach(function (p) {
        map[p.nick] = p.score;
    });
    return map;
}

/** Stores the results as a published gameResult in the results folder of the game's site. */
function saveResults(event, gameId, players) {
    if (!players.length) {
        return;
    }
    try {
        runAsSystem(event, 'draft', function () {
            var game = contentLib.get({key: gameId});
            var site = game && contentLib.getSite({key: gameId});
            if (!site) {
                log.warning('Not saving results: game ' + gameId + ' or its site not found');
                return;
            }

            var maxScore = MAX_QUESTION_SCORE * [].concat(game.data.questions || []).length;
            var result = contentLib.create({
                parentPath: site._path + '/results',
                displayName: game.displayName + ' ' + new Date().toISOString().substring(0, 16).replace('T', ' '),
                contentType: app.name + ':gameResult',
                data: {
                    description: game.displayName,
                    game: gameId,
                    players: players.map(function (p) {
                        return {nick: p.nick, score: Math.min(p.score, maxScore)};
                    })
                }
            });
            contentLib.publish({keys: [result._id], includeDependencies: false});
        });
    } catch (e) {
        log.error('Could not save game results: ' + e.message);
    }
}

// UTILS

function fetchGame(event, gameId) {
    if (!gameId) {
        return null;
    }
    var content = runAsSystem(event, event.data.branch, function () {
        return contentLib.get({key: gameId});
    });
    if (!content || content.type !== app.name + ':game') {
        return null;
    }
    return {
        name: content.displayName,
        id: content._id,
        questions: [].concat(content.data.questions || [])
    };
}

function runAsSystem(event, branch, callback) {
    return contextLib.run({
        repository: event.data.repository,
        branch: branch,
        user: {
            login: 'su',
            idProvider: 'system'
        },
        principals: ['role:system.admin']
    }, callback);
}

function sendToClient(sessionId, message) {
    if (sessionId) {
        webSocketLib.send(sessionId, JSON.stringify(message));
    }
}

/** Pins, game ids and session ids are always strings, whatever the client sent. */
function toKey(value) {
    return value === undefined || value === null || value === '' ? null : String(value);
}

function toQuestionNumber(value) {
    var number = Number(value);
    return number > 0 && number % 1 === 0 ? number : null;
}

function getId(event) {
    return String(event.session.id);
}
