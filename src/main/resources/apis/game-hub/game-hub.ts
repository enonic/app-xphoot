import type {Content, Request, Response, WebSocketEvent} from '@enonic-types/core';
import {create, get as getContent, getSite, publish} from '/lib/xp/content';
import {get as getContext, run} from '/lib/xp/context';
import {
    addPlayer,
    addRemote,
    createFromRemote,
    beginQuestion,
    create as createGame,
    end,
    endQuestion,
    getCurrent,
    getHost,
    getNicks,
    isRemote,
    isRemoteSession,
    isHostSession,
    leave as leaveGame,
    openQuestionFor,
    pauseQuestion,
    reconnectHost,
    remoteCount,
    remoteGroup,
    removePlayer as removeGamePlayer,
    resumeQuestion,
    type Game,
    type QuestionResult
} from '/lib/xphoot/games';
import {error} from '/lib/xphoot/http';
import {normalize} from '/lib/xphoot/nick';
import {leaveGroup, toGroup, toSession} from '/lib/xphoot/relay';
// for the session whose message is handled, which is connected to this node; see relay for others
import {addToGroup, removeFromGroup, send} from '/lib/xp/websocket';

/** Kept with each connection: the site's project. */
interface SocketData {
    repository: string;
    branch: string;
}

type GameEvent = WebSocketEvent<SocketData>;

/** A message from a client: parsed JSON, so nothing in it can be trusted. */
type ClientMessage = Record<string, unknown>;

/** A player in the saved results. */
interface PlayerScore {
    nick: string;
    score: number;
}

/** The game content fields read here; one question comes as an object, more as a list. */
interface GameData {
    questions?: Record<string, unknown> | Record<string, unknown>[];
}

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

// The host page's secret for its game: 16 random bytes, base64url
const HOST_KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/;

// The code of a big screen link: 8 letters and digits, in lower case
const SCREEN_CODE_PATTERN = /^[a-z0-9]{8}$/;

// A host PIN: letters and digits; upper and lower case are the same
const HOST_PIN_PATTERN = /^[A-Za-z0-9]{4,32}$/;

const REMOTE_ERRORS = {
    wrongPin: 'Game not found',
    wrongHostPin: 'Wrong host PIN',
    locked: 'Too many wrong host PINs'
};

// What a remote control can ask the host to do
const REMOTE_COMMANDS = ['go', 'pause', 'next', 'mute', 'remove'];

/**
 * Opens the game websocket. The repository and branch of the request (the site's project) are kept
 * with the connection, since websocket events run without a request context. The data stays on the
 * server.
 */
export const get = (req: Request): Response => {
    if (!req.webSocket) {
        return error(404);
    }

    // requests to the API on the site run in the site's project
    const {repository, branch} = getContext() as {repository: string; branch: string};
    return {
        webSocket: {
            data: {repository, branch},
            subProtocols: ['game']
        }
    };
};

export const webSocketEvent = (event: GameEvent) => {
    if (event.type === 'message') {
        handleMessage(event);
    } else if (event.type === 'close') {
        leave(event);
    }
};

const handleMessage = (event: GameEvent) => {
    if (typeof event.message !== 'string' || event.message.length > MAX_MESSAGE_LENGTH) {
        return;
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(event.message);
    } catch (e) {
        return;
    }
    if (!parsed || typeof parsed !== 'object') {
        return;
    }
    const message = parsed as ClientMessage;

    switch (message.action) {
    case 'join':
        if (message.role === 'host') {
            joinHost(event, message);
        } else if (message.role === 'remote') {
            joinRemote(event, message);
        } else if (message.role === 'control') {
            startFromRemote(event, message);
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
    case 'remote':
        fromRemote(event, message);
        return;
    case 'remoteState':
        toRemotes(event, message);
        return;
    case 'ping':
        // lets clients find out that a connection silently died, e.g. while a phone slept
        reply(getId(event), {action: 'pong'});
        return;
    default:
        if (HOST_ACTIONS.includes(message.action as string)) { // includes only compares
            fromHost(event, message);
        }
    }
};

const joinHost = (event: GameEvent, message: ClientMessage) => {
    const sessionId = getId(event);
    const game = fetchGame(event, toId(message.gameId));
    if (!game) {
        reply(sessionId, {action: 'joinAck', error: 'Game not found'});
        return;
    }

    // a pin means the host is reconnecting to its running game, e.g. after a reload; the game's host
    // key shows it is the same host
    const hostKey = toHostKey(message.hostKey);
    let pin = toPin(message.pin);
    const reconnected = !!pin && reconnectHost(pin, sessionId, game.id, hostKey);
    if (!reconnected) {
        // a new game: its host picks a PIN, for controlling it from another device
        const hostPin = toHostPin(message.hostPin);
        if (!hostPin) {
            reply(sessionId, {action: 'joinAck', error: 'Pick a host PIN', errorType: 'wrongHostPin'});
            return;
        }
        pin = createGame(sessionId, game.id, hostKey, hostPin);
    }
    addToGroup(pin!, sessionId); // set either way
    reply(sessionId, reconnected
        ? {action: 'joinAck', pin, game, players: getNicks(pin!), current: questionState(pin!), remotes: remoteCount(pin!)}
        : {action: 'joinAck', pin, game});
};

/**
 * Where the game is, for a host that reconnects: the number of the current question, whether it is
 * still open, and the time gone since it began, and whether it is paused. Null before the first one.
 */
const questionState = (pin: string) => {
    const current = getCurrent(pin);
    if (!current) {
        return null;
    }
    return {
        number: current.number,
        open: current.correctAnswer === null,
        elapsed: Math.max(0, (current.pausedAt || Date.now()) - current.startedAt),
        paused: !!current.pausedAt
    };
};

/**
 * A remote control joins a running game, to drive it from a phone while the big screen shows no
 * buttons. It needs the game PIN and the host PIN its host picked.
 */
const joinRemote = (event: GameEvent, message: ClientMessage) => {
    const sessionId = getId(event);
    const pin = toPin(message.pin);
    const added = pin ? addRemote(pin, sessionId, toHostPin(message.hostPin)) : {error: 'wrongPin'} as const;
    if (added.error) {
        reply(sessionId, {action: 'joinAck', error: REMOTE_ERRORS[added.error], errorType: added.error});
        return;
    }
    addToGroup(remoteGroup(pin!), sessionId); // added means a pin
    reply(sessionId, {action: 'joinAck', pin, name: fetchGame(event, added.game.gameId)?.name ?? '', bigScreen: !!added.game.host});
    // the host shows its buttons no more, and sends where the game is
    sendToClient(getHost(pin!), {action: 'remoteJoined', pin, remotes: remoteCount(pin!)});
};

/**
 * A remote control starts a game, before the big screen: it picks the quiz and the host PIN, and makes
 * the host key that the big screen joins with, from the link the remote control opens.
 */
const startFromRemote = (event: GameEvent, message: ClientMessage) => {
    const sessionId = getId(event);
    const hostPin = toHostPin(message.hostPin);
    const hostKey = toHostKey(message.hostKey);
    const screen = typeof message.screen === 'string' && SCREEN_CODE_PATTERN.test(message.screen) ? message.screen : null;
    if (!hostPin || !hostKey || !screen) {
        reply(sessionId, {action: 'joinAck', error: 'Pick a host PIN', errorType: 'wrongHostPin'});
        return;
    }
    const game = fetchGame(event, toId(message.gameId));
    if (!game) {
        reply(sessionId, {action: 'joinAck', error: 'Game not found', errorType: 'wrongGame'});
        return;
    }
    const pin = createFromRemote(sessionId, game.id, hostKey, hostPin, screen);
    if (!pin) {
        // another game has the screen code: very unlikely, as the code is random; starting again makes another
        reply(sessionId, {action: 'joinAck', error: 'Try again', errorType: 'notConnected'});
        return;
    }
    addToGroup(remoteGroup(pin), sessionId);
    reply(sessionId, {action: 'joinAck', pin, name: game.name, gameId: game.id, created: true});
};

/** Passes a remote control's command on to the host. */
const fromRemote = (event: GameEvent, message: ClientMessage) => {
    const pin = toPin(message.pin);
    const command = String(message.command);
    if (!pin || !isRemote(getId(event), pin) || !REMOTE_COMMANDS.includes(command)) {
        return;
    }
    sendToClient(getHost(pin), command === 'remove'
        ? {action: 'remote', pin, command, nick: String(message.nick).substring(0, 100)}
        : {action: 'remote', pin, command});
};

/** Passes where the game is on to its remote controls; only from the host. */
const toRemotes = (event: GameEvent, message: ClientMessage) => {
    const pin = toPin(message.pin);
    if (!pin || getHost(pin) !== getId(event)) {
        return;
    }
    toGroup(remoteGroup(pin), JSON.stringify({action: 'remoteState', pin, state: message.state}));
};

const joinPlayer = (event: GameEvent, message: ClientMessage) => {
    const sessionId = getId(event);
    const pin = toPin(message.pin);
    const nick = normalize(message.nick);

    if (!pin) {
        reply(sessionId, {action: 'joinAck', error: 'Game pin is required', errorType: 'wrongPin'});
        return;
    }
    if (!nick) {
        reply(sessionId, {action: 'joinAck', error: 'Nick is required', errorType: 'wrongNick'});
        return;
    }

    const player = addPlayer(pin, sessionId, nick, toId(message.reconnectId));
    if (player.error === 'removed') {
        reply(sessionId, {action: 'joinAck', error: 'Removed from the game by the host', errorType: 'removed'});
        return;
    }
    if (player.error === 'wrongPin') {
        reply(sessionId, {action: 'joinAck', error: `Game with pin [${pin}] not found`, errorType: 'wrongPin'});
        return;
    }
    if (player.error) {
        reply(sessionId, {
            action: 'joinAck',
            error: `The nick '${nick}' is already in use for this game`,
            errorType: 'wrongNick'
        });
        return;
    }

    addToGroup(pin, sessionId);
    reply(sessionId, {action: 'joinAck', pin, nick: player.nick, sessionId});
    if (!player.reconnect) {
        sendToClient(getHost(pin), {action: 'playerJoined', pin, nick: player.nick});
    }
    catchUp(sessionId, pin, player);
};

/**
 * Sends a player what it missed while away (phones drop the connection when the screen locks):
 * the open question, with the time already gone and whether it is paused, or the last result or the
 * final scores.
 */
const catchUp = (sessionId: string, pin: string, {game, reconnect}: {game: Game; reconnect: boolean}) => {
    const {current} = game;
    if (game.ended) {
        reply(sessionId, {action: 'quizEnd', pin, scores: game.scores});
    } else if (current && current.correctAnswer === null) {
        reply(sessionId, {
            action: 'questBegin', pin, number: current.number, question: current.question,
            elapsed: Math.max(0, (current.pausedAt || Date.now()) - current.startedAt)
        });
        if (current.pausedAt) {
            reply(sessionId, {action: 'pause', pin, number: current.number});
        }
    } else if (current && reconnect) {
        reply(sessionId, {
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
const playerAnswer = (event: GameEvent, message: ClientMessage) => {
    const open = openQuestionFor(getId(event));
    const answer = String(message.answer);
    // the question as its host sent it, with the answer texts by color
    if (!open || !ANSWERS.includes(answer) || !(open.current.question as Record<string, unknown>)[answer]) {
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
const fromHost = (event: GameEvent, message: ClientMessage) => {
    const pin = toPin(message.pin);
    if (!pin || getHost(pin) !== getId(event)) {
        return;
    }

    if (message.action === 'questBegin') {
        message.number = beginQuestion(pin, message.question, toQuestionNumber(message.number))?.number;
    } else if (message.action === 'questEnd') {
        const results = validResults(pin, message.results);
        message.results = results;
        message.number = endQuestion(pin, toKey(message.correctAnswer), results)?.number;
    } else if (message.action === 'pause' || message.action === 'resume') {
        const question = message.action === 'pause' ? pauseQuestion(pin) : resumeQuestion(pin);
        if (!question) {
            return; // no open question, or already in that state
        }
        message.number = question.number;
    }
    if (message.action !== 'quizEnd') {
        toGroup(pin, JSON.stringify(message));
        return;
    }

    // Validate scores against the joined players, then end the game and save the results
    const players = validScores(pin, message.scores);
    const scores = Object.fromEntries(players.map(({nick, score}) => [nick, score]));
    toGroup(pin, JSON.stringify({action: 'quizEnd', pin, scores}));
    toGroup(remoteGroup(pin), JSON.stringify({action: 'remoteState', pin, state: {phase: 'over'}}));

    const gameId = end(pin, scores);
    if (gameId) {
        saveResults(event, gameId, players);
    }
};

/** The host removes a player from the lobby, e.g. for an unfitting nick. */
const removePlayer = (event: GameEvent, message: ClientMessage) => {
    const pin = toPin(message.pin);
    if (!pin || getHost(pin) !== getId(event)) {
        return;
    }
    const removed = removeGamePlayer(pin, String(message.nick));
    if (removed?.sessionId) {
        sendToClient(removed.sessionId, {action: 'removed', pin});
        leaveGroup(pin, removed.sessionId);
    }
};

const leave = (event: GameEvent) => {
    const id = getId(event);
    // before the session is forgotten
    const remoteLeft = isRemoteSession(id);
    const hostLeft = isHostSession(id);
    const pin = leaveGame(id);
    if (!pin) {
        return;
    }
    if (remoteLeft) {
        removeFromGroup(remoteGroup(pin), id);
        // the host shows its buttons again when no remote is left
        sendToClient(getHost(pin), {action: 'remoteLeft', pin, remotes: remoteCount(pin)});
    } else {
        removeFromGroup(pin, id);
    }
    if (hostLeft && getHost(pin) === null) {
        // the big screen is gone, unless another took the game over: the remote controls say so
        toGroup(remoteGroup(pin), JSON.stringify({action: 'remoteState', pin, state: {phase: 'noScreen'}}));
    }
};

// RESULTS

/** Scores of players registered in the game, as [{nick, score}], highest first. */
const validScores = (pin: string, scores: unknown): PlayerScore[] => {
    if (!scores || typeof scores !== 'object') {
        return [];
    }
    const nicks = getNicks(pin);
    return Object.entries(scores)
        .map(([nick, score]: [string, unknown]) => ({nick, score: Number(score)}))
        .filter(({nick, score}) => nicks.includes(nick) && Number.isFinite(score) && score >= 0)
        .map(({nick, score}) => ({nick, score: Math.round(score)}))
        .sort((a, b) => b.score - a.score);
};

/** How each joined player did on a question, as {nick: {points, total, place}} with whole numbers. */
const validResults = (pin: string, results: unknown): Record<string, QuestionResult> | undefined => {
    if (!results || typeof results !== 'object') {
        return undefined;
    }
    const nicks = getNicks(pin);
    const count = (value: unknown, min: number) => {
        const number = Math.round(Number(value));
        return Number.isFinite(number) && number >= min ? number : null;
    };
    // fromEntries, so any nick (also "__proto__") is a key of its own
    return Object.fromEntries(nicks
        .map((nick) => {
            // any value: count() checks the fields
            const result = Object.hasOwn(results, nick) ? (results as Record<string, UntrustedResult>)[nick] : null;
            const counts = {points: count(result?.points, 0), total: count(result?.total, 0), place: count(result?.place, 1)};
            return [nick, counts] as const;
        })
        .filter(([, {points, total, place}]) => points !== null && total !== null && place !== null)
    ) as Record<string, QuestionResult>; // only whole results are left
};

type UntrustedResult = {points?: unknown; total?: unknown; place?: unknown} | null | undefined;

/** Stores the results as a published gameResult in the results folder of the game's site. */
const saveResults = (event: GameEvent, gameId: string, players: PlayerScore[]) => {
    if (!players.length) {
        return;
    }
    try {
        runAsSystem(event, 'draft', () => {
            const game = getContent<Content<GameData>>({key: gameId});
            const site = game && getSite({key: gameId});
            if (!site) {
                log.warning(`Not saving results: game ${gameId} or its site not found`);
                return;
            }

            // a site means there is a game
            const maxScore = MAX_QUESTION_SCORE * ([] as unknown[]).concat(game!.data.questions ?? []).length;
            const result = create({
                parentPath: `${site._path}/results`,
                displayName: `${game.displayName} ${new Date().toISOString().substring(0, 16).replace('T', ' ')}`,
                contentType: `${app.name}:gameResult`,
                data: {
                    description: game.displayName,
                    game: gameId,
                    players: players.map(({nick, score}) => ({nick, score: Math.min(score, maxScore)}))
                }
            });
            publish({keys: [result._id], includeDependencies: false});
        });
    } catch (e) {
        log.error(`Could not save game results: ${(e as Error).message}`);
    }
};

// UTILS

const fetchGame = (event: GameEvent, gameId: string | null) => {
    if (!gameId) {
        return null;
    }
    const content = runAsSystem(event, event.data.branch, () => getContent<Content<GameData>>({key: gameId}));
    if (content?.type !== `${app.name}:game`) {
        return null;
    }
    return {
        name: content.displayName,
        id: content._id,
        questions: ([] as Record<string, unknown>[]).concat(content.data.questions ?? [])
    };
};

const runAsSystem = <T>(event: GameEvent, branch: string, callback: () => T) => run({
    repository: event.data.repository,
    branch,
    user: {
        login: 'su',
        idProvider: 'system'
    },
    principals: ['role:system.admin']
}, callback);

/** Answers the session whose message is being handled: it is connected to this node. */
const reply = (sessionId: string, message: object) => send(sessionId, JSON.stringify(message));

/** Sends to a session that may be connected to another node of the cluster. */
const sendToClient = (sessionId: string | null, message: object) => {
    if (sessionId) {
        toSession(sessionId, JSON.stringify(message));
    }
};

/** Pins, game ids and session ids are always strings; the client may send numbers, but nothing else. */
const toKey = (value: unknown) => ((typeof value === 'string' && value !== '') || Number.isFinite(value) ? String(value) : null);

/** A game PIN: five digits, or null. */
const toPin = (value: unknown) => {
    const pin = toKey(value);
    return pin && PIN_PATTERN.test(pin) ? pin : null;
};

/** A session or content id the client sends back: an ordinary key, or null. */
/** A host PIN: the pattern, or null. */
const toHostPin = (value: unknown) => {
    const pin = typeof value === 'string' ? value.trim() : '';
    return HOST_PIN_PATTERN.test(pin) ? pin : null;
};

/** A host key: the pattern, or null. */
const toHostKey = (value: unknown) => (typeof value === 'string' && HOST_KEY_PATTERN.test(value) ? value : null);

const toId = (value: unknown) => {
    const id = toKey(value);
    return id && id.length <= 100 ? id : null;
};

const toQuestionNumber = (value: unknown) => {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? number : null;
};

const getId = (event: GameEvent) => String(event.session.id);
