const webSocketLib = require('/lib/xp/websocket');
const contentLib = require('/lib/xp/content');
const contextLib = require('/lib/xp/context');
const games = require('/lib/xphoot/games');
const http = require('/lib/xphoot/http');
const siteLib = require('/lib/xphoot/site');
const nickLib = require('/lib/xphoot/nick');

// Messages the host sends to drive the game; forwarded to everyone in the game
const HOST_ACTIONS = ['questBegin', 'questEnd', 'pause', 'resume', 'showScores', 'quizEnd'];

const ANSWERS = ['red', 'blue', 'green', 'yellow'];

// Highest score a player can get for one question (see calculateScore in xphoot-host.js)
const MAX_QUESTION_SCORE = 1000;

// How much less time than the server measured a player may report for an answer:
// the question reaches phones a little after it starts on the server
const LATENCY_ALLOWANCE_MS = 3000;

// The longest message read: a question with its texts fits many times over
const MAX_MESSAGE_LENGTH = 64 * 1024;

const PIN_PATTERN = /^\d{5}$/;

/**
 * Opens the game websocket. The repository and branch of the request (the site's project) are kept
 * with the connection, since websocket events run without a request context, and so is the site's
 * host PIN. The data stays on the server.
 */
exports.get = (req) => {
    if (!req.webSocket) {
        return http.error(404);
    }

    const {repository, branch} = contextLib.get();
    const hostPin = siteLib.getSiteConfig()?.hostPin;
    return {
        webSocket: {
            data: {
                repository,
                branch,
                hostPin: hostPin ? String(hostPin).trim() : ''
            },
            subProtocols: ['game']
        }
    };
};

exports.webSocketEvent = (event) => {
    if (event.type === 'message') {
        handleMessage(event);
    } else if (event.type === 'close') {
        leave(event);
    }
};

const handleMessage = (event) => {
    if (typeof event.message !== 'string' || event.message.length > MAX_MESSAGE_LENGTH) {
        return;
    }
    let message;
    try {
        message = JSON.parse(event.message);
    } catch (e) {
        return;
    }
    if (!message || typeof message !== 'object') {
        return;
    }

    switch (message.action) {
    case 'join':
        if (message.role === 'host') {
            joinHost(event, message);
        } else if (message.role === 'player') {
            joinPlayer(event, message);
        }
        return;
    case 'playerAnswer':
        playerAnswer(event, message);
        return;
    case 'removePlayer':
        removePlayer(event, message);
        return;
    case 'ping':
        // lets clients find out that a connection silently died, e.g. while a phone slept
        sendToClient(getId(event), {action: 'pong'});
        return;
    default:
        if (HOST_ACTIONS.includes(message.action)) {
            fromHost(event, message);
        }
    }
};

const joinHost = (event, message) => {
    const sessionId = getId(event);
    const hostPinError = checkHostPin(event, message.hostPin);
    if (hostPinError) {
        sendToClient(sessionId, {action: 'joinAck', error: hostPinError, errorType: 'wrongHostPin'});
        return;
    }
    const game = fetchGame(event, toId(message.gameId));
    if (!game) {
        sendToClient(sessionId, {action: 'joinAck', error: 'Game not found'});
        return;
    }

    // a pin means the host is reconnecting to its running game
    let pin = toPin(message.pin);
    if (!pin || !games.reconnectHost(pin, sessionId, game.id)) {
        pin = games.create(sessionId, game.id);
    }
    webSocketLib.addToGroup(pin, sessionId);
    sendToClient(sessionId, {action: 'joinAck', pin, game});
};

/**
 * Hosts see every answer, so when the site has a host PIN, every host join needs it, also the rejoin
 * after a lost connection. Returns an error message, or null when the host may join.
 */
const checkHostPin = (event, hostPin) => {
    const expected = event.data.hostPin;
    if (!expected || sameText(String(hostPin ?? '').trim(), expected)) {
        return null;
    }
    return hostPin ? 'Wrong host PIN.' : 'Enter the host PIN.';
};

/** Compares in the same time however much of the text matches, so timing does not give a PIN away. */
const sameText = (a, b) => {
    let difference = a.length ^ b.length;
    for (let i = 0; i < b.length; i++) {
        difference |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ b.charCodeAt(i);
    }
    return difference === 0;
};

const joinPlayer = (event, message) => {
    const sessionId = getId(event);
    const pin = toPin(message.pin);
    const nick = nickLib.normalize(message.nick);

    if (!pin) {
        sendToClient(sessionId, {action: 'joinAck', error: 'Game pin is required', errorType: 'wrongPin'});
        return;
    }
    if (!nick) {
        sendToClient(sessionId, {action: 'joinAck', error: 'Nick is required', errorType: 'wrongNick'});
        return;
    }

    const player = games.addPlayer(pin, sessionId, nick, toId(message.reconnectId));
    if (player.error === 'removed') {
        sendToClient(sessionId, {action: 'joinAck', error: 'Removed from the game by the host', errorType: 'removed'});
        return;
    }
    if (player.error === 'wrongPin') {
        sendToClient(sessionId, {action: 'joinAck', error: `Game with pin [${pin}] not found`, errorType: 'wrongPin'});
        return;
    }
    if (player.error) {
        sendToClient(sessionId, {
            action: 'joinAck',
            error: `The nick '${nick}' is already in use for this game`,
            errorType: 'wrongNick'
        });
        return;
    }

    webSocketLib.addToGroup(pin, sessionId);
    sendToClient(sessionId, {action: 'joinAck', pin, nick: player.nick, sessionId});
    if (!player.reconnect) {
        sendToClient(games.getHost(pin), {action: 'playerJoined', pin, nick: player.nick});
    }
    catchUp(sessionId, pin, player);
};

/**
 * Sends a player what it missed while away (phones drop the connection when the screen locks):
 * the open question, with the time already gone and whether it is paused, or the last result or the
 * final scores.
 */
const catchUp = (sessionId, pin, {game, reconnect}) => {
    const {current} = game;
    if (game.ended) {
        sendToClient(sessionId, {action: 'quizEnd', pin, scores: game.scores});
    } else if (current && current.correctAnswer === null) {
        sendToClient(sessionId, {
            action: 'questBegin', pin, number: current.number, question: current.question,
            elapsed: Math.max(0, (current.pausedAt || Date.now()) - current.startedAt)
        });
        if (current.pausedAt) {
            sendToClient(sessionId, {action: 'pause', pin, number: current.number});
        }
    } else if (current && reconnect) {
        sendToClient(sessionId, {
            action: 'questEnd', pin, number: current.number, correctAnswer: current.correctAnswer,
            results: current.results ?? undefined
        });
    }
};

/**
 * Passes an answer on to the host. Who answered and to which question come from the server, not from
 * the message, so a player can only answer for itself. The time the phone reports is kept within what
 * the server measured, so it cannot be faked much.
 */
const playerAnswer = (event, message) => {
    const open = games.openQuestionFor(getId(event));
    const answer = String(message.answer);
    if (!open || !ANSWERS.includes(answer) || !open.current.question[answer]) {
        return;
    }
    const elapsed = Math.max(0, Date.now() - open.current.startedAt);
    const reported = Number(message.timeUsed);
    const timeUsed = Number.isFinite(reported)
        ? Math.min(elapsed, Math.max(reported, elapsed - LATENCY_ALLOWANCE_MS))
        : elapsed;

    sendToClient(open.host, {
        action: 'playerAnswer', pin: open.pin, nick: open.nick, number: open.current.number,
        answer, timeUsed: Math.round(timeUsed)
    });
};

/** Forwards game-driving messages to everyone in the game, but only when they come from its host. */
const fromHost = (event, message) => {
    const pin = toPin(message.pin);
    if (!pin || games.getHost(pin) !== getId(event)) {
        return;
    }

    if (message.action === 'questBegin') {
        message.number = games.beginQuestion(pin, message.question, toQuestionNumber(message.number))?.number;
    } else if (message.action === 'questEnd') {
        message.results = validResults(pin, message.results);
        message.number = games.endQuestion(pin, toKey(message.correctAnswer), message.results)?.number;
    } else if (message.action === 'pause' || message.action === 'resume') {
        const question = message.action === 'pause' ? games.pauseQuestion(pin) : games.resumeQuestion(pin);
        if (!question) {
            return; // no open question, or already in that state
        }
        message.number = question.number;
    }
    if (message.action !== 'quizEnd') {
        webSocketLib.sendToGroup(pin, JSON.stringify(message));
        return;
    }

    // Validate scores against the joined players, then end the game and save the results
    const players = validScores(pin, message.scores);
    const scores = Object.fromEntries(players.map(({nick, score}) => [nick, score]));
    webSocketLib.sendToGroup(pin, JSON.stringify({action: 'quizEnd', pin, scores}));

    const gameId = games.end(pin, scores);
    if (gameId) {
        saveResults(event, gameId, players);
    }
};

/** The host removes a player from the lobby, e.g. for an unfitting nick. */
const removePlayer = (event, message) => {
    const pin = toPin(message.pin);
    if (!pin || games.getHost(pin) !== getId(event)) {
        return;
    }
    const removed = games.removePlayer(pin, String(message.nick));
    if (removed?.sessionId) {
        sendToClient(removed.sessionId, {action: 'removed', pin});
        webSocketLib.removeFromGroup(pin, removed.sessionId);
    }
};

const leave = (event) => {
    const id = getId(event);
    const pin = games.leave(id);
    if (pin) {
        webSocketLib.removeFromGroup(pin, id);
    }
};

// RESULTS

/** Scores of players registered in the game, as [{nick, score}], highest first. */
const validScores = (pin, scores) => {
    if (!scores || typeof scores !== 'object') {
        return [];
    }
    const nicks = games.getNicks(pin);
    return Object.entries(scores)
        .map(([nick, score]) => ({nick, score: Number(score)}))
        .filter(({nick, score}) => nicks.includes(nick) && Number.isFinite(score) && score >= 0)
        .map(({nick, score}) => ({nick, score: Math.round(score)}))
        .sort((a, b) => b.score - a.score);
};

/** How each joined player did on a question, as {nick: {points, total, place}} with whole numbers. */
const validResults = (pin, results) => {
    if (!results || typeof results !== 'object') {
        return undefined;
    }
    const nicks = games.getNicks(pin);
    const count = (value, min) => {
        const number = Math.round(Number(value));
        return Number.isFinite(number) && number >= min ? number : null;
    };
    // fromEntries, so any nick (also "__proto__") is a key of its own
    return Object.fromEntries(nicks
        .map((nick) => {
            const result = Object.hasOwn(results, nick) ? results[nick] : null;
            return [nick, {points: count(result?.points, 0), total: count(result?.total, 0), place: count(result?.place, 1)}];
        })
        .filter(([, {points, total, place}]) => points !== null && total !== null && place !== null));
};

/** Stores the results as a published gameResult in the results folder of the game's site. */
const saveResults = (event, gameId, players) => {
    if (!players.length) {
        return;
    }
    try {
        runAsSystem(event, 'draft', () => {
            const game = contentLib.get({key: gameId});
            const site = game && contentLib.getSite({key: gameId});
            if (!site) {
                log.warning(`Not saving results: game ${gameId} or its site not found`);
                return;
            }

            const maxScore = MAX_QUESTION_SCORE * [].concat(game.data.questions ?? []).length;
            const result = contentLib.create({
                parentPath: `${site._path}/results`,
                displayName: `${game.displayName} ${new Date().toISOString().substring(0, 16).replace('T', ' ')}`,
                contentType: `${app.name}:gameResult`,
                data: {
                    description: game.displayName,
                    game: gameId,
                    players: players.map(({nick, score}) => ({nick, score: Math.min(score, maxScore)}))
                }
            });
            contentLib.publish({keys: [result._id], includeDependencies: false});
        });
    } catch (e) {
        log.error(`Could not save game results: ${e.message}`);
    }
};

// UTILS

const fetchGame = (event, gameId) => {
    if (!gameId) {
        return null;
    }
    const content = runAsSystem(event, event.data.branch, () => contentLib.get({key: gameId}));
    if (content?.type !== `${app.name}:game`) {
        return null;
    }
    return {
        name: content.displayName,
        id: content._id,
        questions: [].concat(content.data.questions ?? [])
    };
};

const runAsSystem = (event, branch, callback) => contextLib.run({
    repository: event.data.repository,
    branch,
    user: {
        login: 'su',
        idProvider: 'system'
    },
    principals: ['role:system.admin']
}, callback);

const sendToClient = (sessionId, message) => {
    if (sessionId) {
        webSocketLib.send(sessionId, JSON.stringify(message));
    }
};

/** Pins, game ids and session ids are always strings; the client may send numbers, but nothing else. */
const toKey = (value) => ((typeof value === 'string' && value !== '') || Number.isFinite(value) ? String(value) : null);

/** A game PIN: five digits, or null. */
const toPin = (value) => {
    const pin = toKey(value);
    return pin && PIN_PATTERN.test(pin) ? pin : null;
};

/** A session or content id the client sends back: an ordinary key, or null. */
const toId = (value) => {
    const id = toKey(value);
    return id && id.length <= 100 ? id : null;
};

const toQuestionNumber = (value) => {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? number : null;
};

const getId = (event) => String(event.session.id);
