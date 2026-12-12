var webSocketLib = require('/lib/xp/websocket');
var contentLib = require('/lib/xp/content');
var contextLib = require('/lib/xp/context');

var repositoryId = 'com.enonic.cms.xphoot';

// Game state lives in Java, shared by all script contexts (module state is per context on GraalJS)
var registry = __.newBean('com.enonic.app.xphoot.GameRegistry');

// Messages the master sends to drive the game; forwarded to everyone in the game
var MASTER_ACTIONS = ['questBegin', 'questEnd', 'showScores', 'quizEnd'];

function handleGet(req) {
    if (!req.webSocket) {
        return {
            status: 404
        };
    }

    return {
        webSocket: {
            data: {
                branch: req.branch || 'draft'
            },
            subProtocols: ['game']
        }
    };
}

function handleEvent(event) {
    if (event.type === 'open') {
        sendToClient(getId(event), {action: 'Connected'});
    } else if (event.type === 'message') {
        handleMessage(event);
    } else if (event.type === 'close') {
        leave(event);
    }
}

function handleMessage(event) {
    var message;
    try {
        message = JSON.parse(event.message);
    } catch (e) {
        return;
    }

    switch (message.action) {
    case 'KeepAlive':
        return;
    case 'join':
        join(event, message);
        return;
    case 'playerAnswer':
        playerAnswer(event, message);
        return;
    default:
        forwardFromMaster(event, message);
    }
}

function playerAnswer(event, message) {
    var pin = toKey(message.pin);
    var master = pin && registry.getMaster(pin);

    if (!master) {
        sendToClient(getId(event), {action: 'answerAck', error: 'not able to submit to game with pin [' + pin + ']'});
        return;
    }

    sendToClient(master, message);
}

function join(event, message) {
    var sessionId = getId(event);
    var pin, nick, game, oldSessionId;

    if (message.role === 'master') {
        pin = message.pin ? toKey(message.pin) : createPin(); // a pin means the master is reconnecting
        registry.setMaster(pin, sessionId);
        webSocketLib.addToGroup(pin, sessionId);

        game = fetchGame(message.gameId, event.data && event.data.branch);
        sendToClient(sessionId, {action: 'joinAck', pin: pin, game: game});

    } else if (message.role === 'player') {
        pin = toKey(message.pin);
        nick = String(message.nick || '').trim();
        oldSessionId = message.reconnectId ? toKey(message.reconnectId) : null;

        if (!pin || !registry.hasGame(pin)) {
            sendToClient(sessionId, {action: 'joinAck', error: 'Game with pin [' + pin + '] not found', errorType: 'wrongPin'});
            return;
        }
        if (!nick) {
            sendToClient(sessionId, {action: 'joinAck', error: 'Nick is required', errorType: 'wrongNick'});
            return;
        }

        if (oldSessionId && registry.getPlayerPin(oldSessionId) === pin) {
            // reconnect
            registry.removePlayer(oldSessionId);
            registry.addPlayer(sessionId, pin, nick);
            webSocketLib.addToGroup(pin, sessionId);
            sendToClient(sessionId, {action: 'joinAck', pin: pin, nick: nick, sessionId: sessionId});
            return;
        }

        // new player
        if (registry.isNickInUse(pin, nick)) {
            sendToClient(sessionId, {
                action: 'joinAck',
                error: "The nick '" + nick + "' is already in use for this game", errorType: 'wrongNick'
            });
            return;
        }

        registry.addPlayer(sessionId, pin, nick);
        webSocketLib.addToGroup(pin, sessionId);
        sendToClient(sessionId, {action: 'joinAck', pin: pin, nick: nick, sessionId: sessionId});
        sendToClient(registry.getMaster(pin), {action: 'playerJoined', pin: pin, nick: nick});
    }
}

function leave(event) {
    var id = getId(event);
    var pin = registry.removeMasterSession(id);
    if (pin) {
        webSocketLib.removeFromGroup(pin, id);
    }
}

/** Forwards game-driving messages to the game's group, but only when they come from its master. */
function forwardFromMaster(event, message) {
    var pin = toKey(message.pin);
    if (!pin || MASTER_ACTIONS.indexOf(message.action) === -1 || registry.getMaster(pin) !== getId(event)) {
        return;
    }
    webSocketLib.sendToGroup(pin, JSON.stringify(message));
}

function sendToClient(sessionId, message) {
    if (sessionId) {
        webSocketLib.send(sessionId, JSON.stringify(message));
    }
}

function createPin() {
    var pin;
    do {
        pin = String(Math.floor(Math.random() * 90000) + 10000);
    } while (registry.hasGame(pin));
    return pin;
}

/** Java methods take strings; GraalJS does not coerce numbers to strings. */
function toKey(value) {
    return value === undefined || value === null || value === '' ? null : String(value);
}

function getId(event) {
    return String(event.session.id);
}

function fetchGame(id, branch) {
    var content = contextLib.run({
        repository: repositoryId,
        branch: branch || 'draft',
        principals: ['role:system.admin']
    }, function () {
        return contentLib.get({key: id});
    });

    return {
        name: content.displayName,
        id: content._id,
        questions: [].concat(content.data.questions)
    };
}

exports.webSocketEvent = handleEvent;

exports.get = handleGet;
