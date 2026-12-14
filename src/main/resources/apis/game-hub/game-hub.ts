import type {Content, Request, Response, WebSocketEvent} from '@enonic-types/core';
import {create, get as getContent, getSite, getSiteConfig as getContentSiteConfig, publish as publishContent} from '/lib/xp/content';
import {get as getContext, run} from '/lib/xp/context';
import type {SiteConfig} from '/lib/xphoot/site';
import {
    addPlayer,
    addRemote,
    addScreen,
    change,
    checkStartPin,
    create as createGame,
    getGame,
    getSession,
    leave as leaveGame,
    removePlayer as removeGamePlayer
} from '/lib/xphoot/games';
import {
    answer as answerRule,
    catchUp,
    next,
    playerNews,
    remoteState,
    screenState,
    start,
    tick as tickRule,
    togglePause,
    toggleMute,
    type Game,
    type Question
} from '/lib/xphoot/play';
import {getAvatars, MAX_AVATAR_LENGTH, removeAvatar, setAvatar, toAvatar} from '/lib/xphoot/avatars';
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
    questions?: Question | Question[];
}

// The longest message read: a player's join with a photo; an answer fits many times over
const MAX_MESSAGE_LENGTH = MAX_AVATAR_LENGTH + 1024;

const PIN_PATTERN = /^\d{5}$/;

// The code of a big screen link: 8 letters and digits, in lower case
const SCREEN_CODE_PATTERN = /^[a-z0-9]{8}$/;

// A host PIN: letters and digits; upper and lower case are the same
const HOST_PIN_PATTERN = /^[A-Za-z0-9]{4,32}$/;

const REMOTE_ERRORS = {
    wrongPin: 'Game not found',
    wrongHostPin: 'Wrong host PIN',
    locked: 'Too many wrong host PINs'
};

// What the remote control can do
const COMMANDS: Record<string, (game: Game, now: number) => Game | null> = {
    go: start,
    pause: togglePause,
    mute: toggleMute,
    next
};

/**
 * Opens the game websocket. The repository and branch of the request (the site's project) are kept
 * with the connection, since websocket events run without a request context. The data stays on the
 * server.
 */
export const GET = (req: Request): Response => {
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
        if (message.role === 'control') {
            startGame(event, message);
        } else if (message.role === 'remote') {
            joinRemote(event, message);
        } else if (message.role === 'screen') {
            joinScreen(event, message);
        } else if (message.role === 'player') {
            joinPlayer(event, message);
        }
        return;
    case 'playerAnswer':
        playerAnswer(event, message);
        return;
    case 'remote':
        command(event, message);
        return;
    case 'tick':
        tick(event, message);
        return;
    case 'ping':
        // lets clients find out that a connection silently died, e.g. while a phone slept
        reply(getId(event), {action: 'pong'});
        return;
    default:
    }
};

/**
 * The remote control starts a game: it picks the quiz and the host PIN, which it needs to control the
 * game again from another device, and makes the code big screens show the game with.
 */
const startGame = (event: GameEvent, message: ClientMessage) => {
    const sessionId = getId(event);
    const hostPin = toHostPin(message.hostPin);
    const screen = typeof message.screen === 'string' && SCREEN_CODE_PATTERN.test(message.screen) ? message.screen : null;
    if (!hostPin || !screen) {
        reply(sessionId, {action: 'joinAck', error: 'Pick a host PIN', errorType: 'wrongHostPin'});
        return;
    }
    const game = fetchGame(event, toId(message.gameId));
    if (!game || !game.questions.length) {
        reply(sessionId, {action: 'joinAck', error: 'Game not found', errorType: 'wrongGame'});
        return;
    }
    // a site may want a start PIN for new games (site config)
    const startPin = game.startPin ? checkStartPin(game.site, game.startPin, toHostPin(message.startPin)) : 'ok';
    if (startPin !== 'ok') {
        reply(sessionId, startPin === 'locked'
            ? {action: 'joinAck', error: 'Too many wrong start PINs', errorType: 'startLocked'}
            : {action: 'joinAck', error: 'Wrong start PIN', errorType: 'wrongStartPin'});
        return;
    }
    const pin = createGame(sessionId, {gameId: game.id, repository: event.data.repository, name: game.name, questions: game.questions, hostPin, screen});
    if (!pin) {
        // another game has the screen code: very unlikely, as the code is random; starting again makes another
        reply(sessionId, {action: 'joinAck', error: 'Try again', errorType: 'notConnected'});
        return;
    }
    reply(sessionId, {action: 'joinAck', pin, name: game.name, gameId: game.id, screen, created: true});
    reply(sessionId, {action: 'remoteState', pin, state: remoteState(getGame(pin)!, Date.now())});
};

/**
 * A remote control takes over a running game, e.g. after a reload or from another device. It needs the
 * game PIN and the host PIN its host picked. The one before is told it no longer controls the game.
 */
const joinRemote = (event: GameEvent, message: ClientMessage) => {
    const sessionId = getId(event);
    const pin = toPin(message.pin);
    const added = pin ? addRemote(pin, sessionId, toHostPin(message.hostPin)) : {error: 'wrongPin'} as const;
    if (added.error) {
        reply(sessionId, {action: 'joinAck', error: REMOTE_ERRORS[added.error], errorType: added.error});
        return;
    }
    if (added.previous) {
        sendToClient(added.previous, {action: 'replaced', pin});
    }
    const {game} = added;
    reply(sessionId, {action: 'joinAck', pin, name: game.name, gameId: game.gameId, screen: game.screen});
    reply(sessionId, {action: 'remoteState', pin, state: remoteState(game, Date.now())});
    sendAvatars(sessionId, pin!, game); // no error: a pin
};

/** A big screen shows the game of a screen code: any number of them can. */
const joinScreen = (event: GameEvent, message: ClientMessage) => {
    const sessionId = getId(event);
    const code = typeof message.screen === 'string' ? message.screen.trim().toLowerCase() : '';
    const added = SCREEN_CODE_PATTERN.test(code) ? addScreen(code, sessionId) : null;
    if (!added) {
        reply(sessionId, {action: 'joinAck', error: 'No game has that screen code', errorType: 'wrongScreen'});
        return;
    }
    const {pin, game} = added;
    addToGroup(screenGroup(pin), sessionId);
    reply(sessionId, {action: 'joinAck', pin, name: game.name, gameId: game.gameId});
    reply(sessionId, {action: 'state', pin, state: screenState(game, pin, Date.now())});
    sendAvatars(sessionId, pin, game);
    toRemote(pin, game); // with one more big screen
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
        // a photo comes with the first join only; the big screens and the remote control get it before the player
        const avatar = toAvatar(message.avatar);
        if (avatar) {
            setAvatar(pin, player.nick, avatar);
            announceAvatar(pin, player.game, player.nick, avatar);
        } else {
            removeAvatar(pin, player.nick);
        }
        publish(pin, player.game);
    }
    catchUp(player.game, pin, player.reconnect, Date.now(), player.nick).forEach((msg) => reply(sessionId, msg));
};

/**
 * A player's answer to the open question. Who answered comes from the server, so a player can only answer
 * for itself, and only from its current session: not from one that a reconnect replaced. The phone hears
 * that the answer got through, also when it sent the same answer again.
 */
const playerAnswer = (event: GameEvent, message: ClientMessage) => {
    const sessionId = getId(event);
    const session = getSession(sessionId);
    const nick = session?.nick;
    if (!session || !nick) {
        return;
    }
    const isCurrent = (game: Game) => Object.hasOwn(game.ids, nick) && game.ids[nick] === sessionId;
    const changed = change(session.pin, (game, now) => (isCurrent(game) ? answerRule(game, nick, message.answer, message.timeUsed, message.number, now) : null));
    moveOn(event, session.pin, changed); // how many have answered; maybe everyone, and the question closes sooner
    const game = changed?.after ?? getGame(session.pin);
    const given = game && isCurrent(game) && Object.hasOwn(game.answers, nick) ? game.answers[nick] : null;
    if (given && given.answer === message.answer && Number(message.number) === game!.number) {
        reply(sessionId, {action: 'answerAck', pin: session.pin, number: game!.number, answer: given.answer});
    }
};

/**
 * A command from the game's remote control: Go!, Pause, Mute, Next, removing a player from the lobby, or
 * a sound on the big screens.
 */
const command = (event: GameEvent, message: ClientMessage) => {
    const pin = toPin(message.pin);
    const name = String(message.command);
    if (!pin || !isRemoteOf(getId(event), pin)) {
        return;
    }
    if (name === 'sound') {
        // a moment's fun, not part of the game: the big screens play it unless muted
        if (getGame(pin)?.muted === false) {
            toGroup(screenGroup(pin), JSON.stringify({action: 'sound', pin})); // the site's theme says which
        }
        return;
    }
    if (name === 'remove') {
        const removed = removeGamePlayer(pin, String(message.nick));
        if (removed) {
            // the nick is free again: whoever takes it next does not get this player's photo
            removeAvatar(pin, String(message.nick));
            announceAvatar(pin, removed.game, String(message.nick), null);
        }
        if (removed?.sessionId) {
            sendToClient(removed.sessionId, {action: 'removed', pin});
            leaveGroup(pin, removed.sessionId);
        }
        if (removed) {
            publish(pin, removed.game);
        }
        return;
    }
    if (Object.hasOwn(COMMANDS, name)) {
        moveOn(event, pin, change(pin, COMMANDS[name]));
    }
};

/**
 * A big screen or the remote control finds the step's time up: the game moves on, unless another tick
 * was first or the clocks differ. Then the sender gets the state again, to wait for the time left.
 */
const tick = (event: GameEvent, message: ClientMessage) => {
    const sessionId = getId(event);
    const pin = toPin(message.pin);
    const session = getSession(sessionId);
    if (!pin || session?.pin !== pin || !(session.screen || session.remote)) {
        return;
    }
    const changed = change(pin, (game, now) => tickRule(game, message.step, now));
    if (changed) {
        moveOn(event, pin, changed);
        return;
    }
    const game = getGame(pin);
    if (game) {
        reply(sessionId, session.screen
            ? {action: 'state', pin, state: screenState(game, pin, Date.now())}
            : {action: 'remoteState', pin, state: remoteState(game, Date.now())});
    }
};

/** Passes a change of the game on: to the players what they need, to the big screens and the remote control all of it. */
const moveOn = (event: GameEvent, pin: string, changed: {before: Game; after: Game} | null) => {
    if (!changed) {
        return;
    }
    const {before, after} = changed;
    playerNews(before, after, pin).forEach((msg) => toGroup(pin, JSON.stringify(msg)));
    publish(pin, after);
    if (after.ended && !before.ended) {
        saveResults(after.repository ?? event.data.repository, after.gameId, finalScores(after));
    }
};

/** Shows the game as it is now on the big screens and the remote control. */
const publish = (pin: string, game: Game) => {
    toGroup(screenGroup(pin), JSON.stringify({action: 'state', pin, state: screenState(game, pin, Date.now())}));
    toRemote(pin, game);
};

/** A player's photo, to the big screens and the remote control; null takes it away. */
const announceAvatar = (pin: string, game: Game, nick: string, avatar: string | null) => {
    const news = {action: 'avatar', pin, nick, avatar};
    toGroup(screenGroup(pin), JSON.stringify(news));
    sendToClient(game.remote, news);
};

/** The players' photos, one message each, to a big screen or remote control that has just joined. */
const sendAvatars = (sessionId: string, pin: string, game: Game) => {
    for (const [nick, avatar] of getAvatars(pin, game.nicks)) {
        reply(sessionId, {action: 'avatar', pin, nick, avatar});
    }
};

const toRemote = (pin: string, game: Game) => {
    sendToClient(game.remote, {action: 'remoteState', pin, state: remoteState(game, Date.now())});
};

const leave = (event: GameEvent) => {
    const id = getId(event);
    const left = leaveGame(id);
    if (!left) {
        return;
    }
    const {session, game} = left;
    if (session.screen) {
        removeFromGroup(screenGroup(session.pin), id);
        if (game) {
            toRemote(session.pin, game); // with one big screen less
        }
    } else if (!session.remote) {
        removeFromGroup(session.pin, id);
    }
};

/** The game's big screens, as a websocket group. Players are in the group named by the pin. */
const screenGroup = (pin: string) => `${pin}/screen`;

const isRemoteOf = (sessionId: string, pin: string) => {
    const session = getSession(sessionId);
    return !!session?.remote && session.pin === pin && getGame(pin)?.remote === sessionId;
};

// RESULTS

/** Everyone who played, also those who never scored, as [{nick, score}], highest first. */
const finalScores = (game: Game): PlayerScore[] => game.nicks
    .map((nick) => ({nick, score: Object.hasOwn(game.totals, nick) ? game.totals[nick] : 0}))
    .sort((a, b) => b.score - a.score);

/**
 * Stores the results as a published gameResult in the results folder of the game's site, in the project
 * the game was started in: the session that ends the game may have joined from another site.
 */
const saveResults = (repository: string, gameId: string, players: PlayerScore[]) => {
    if (!players.length) {
        return;
    }
    try {
        runAsSystem(repository, 'draft', () => {
            const game = getContent<Content<GameData>>({key: gameId});
            const site = game && getSite({key: gameId});
            if (!site) {
                log.warning(`Not saving results: game ${gameId} or its site not found`);
                return;
            }

            const result = create({
                parentPath: `${site._path}/results`,
                displayName: `${game.displayName} ${new Date().toISOString().substring(0, 16).replace('T', ' ')}`,
                contentType: `${app.name}:gameResult`,
                data: {
                    description: game.displayName,
                    game: gameId,
                    // the scores the game counted, from the questions it was played with, which the quiz may no longer have
                    players: players.map(({nick, score}) => ({nick, score}))
                }
            });
            publishContent({keys: [result._id], includeDependencies: false});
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
    const {repository, branch} = event.data;
    const content = runAsSystem(repository, branch, () => getContent<Content<GameData>>({key: gameId}));
    if (content?.type !== `${app.name}:game`) {
        return null;
    }
    const config = runAsSystem(repository, branch, () => getContentSiteConfig<SiteConfig>({key: content._id, applicationKey: app.name}));
    const site = runAsSystem(repository, branch, () => getSite({key: content._id}));
    return {
        name: content.displayName,
        id: content._id,
        startPin: typeof config?.startPin === 'string' ? config.startPin.trim() : '',
        // the site's start PIN tries are counted together, whichever quiz is started
        site: `${repository}:${site?._id ?? ''}`,
        questions: ([] as Question[]).concat(content.data.questions ?? [])
    };
};

const runAsSystem = <T>(repository: string, branch: string, callback: () => T) => run({
    repository,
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

/** A host PIN: the pattern, or null. */
const toHostPin = (value: unknown) => {
    const pin = typeof value === 'string' ? value.trim() : '';
    return HOST_PIN_PATTERN.test(pin) ? pin : null;
};

/** A session or content id the client sends back: an ordinary key, or null. */
const toId = (value: unknown) => {
    const id = toKey(value);
    return id && id.length <= 100 ? id : null;
};

const getId = (event: GameEvent) => String(event.session.id);
