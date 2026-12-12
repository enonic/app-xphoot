import {$, show, hide, createSocket, format, plural, newHostKey, newScreenCode} from './xphoot-common.js';
import type {PluralPhrases} from './xphoot-common.js';
import './xphoot-pwa.js';

/** The page config, from the remote controller. */
interface RemoteConfig {
    wsUrl: string;
    /** The big screen: a game started here opens it at hostUrl/<screen code>. */
    hostUrl: string;
    games: {id: string; name: string}[];
    lang: string;
    t: {
        remote: Record<'connect' | 'noScreen' | 'noGame' | 'locked' | 'gamePinMissing' | 'hostPinMissing'
            | 'notConnected' | 'quizMissing' | 'lobby' | 'question' | 'answers' | 'scores' | 'over'
            | 'resume' | 'unmute' | 'connectionLost' | 'reconnected' | 'leave' | 'newGame', string> & {answered: string};
        host: {
            hostPinWrong: string;
            hostPinMissing: string;
            joined: PluralPhrases;
            remove: string;
            pause: string;
            mute: string;
        };
    };
}

/** The game this page controls, kept in sessionStorage so a reload goes on controlling it. */
interface Controlled {
    pin: string;
    hostPin: string;
    /** Only when this page started the game: the code of the big screen link. */
    screen?: string;
}

/** Where the game is, as the host screen sends it. From the network: checked before use. */
interface RemoteState {
    phase?: unknown;
    question?: unknown;
    questions?: unknown;
    answered?: unknown;
    players?: unknown;
    paused?: unknown;
    muted?: unknown;
    canPause?: unknown;
    canNext?: unknown;
}

interface RemoteMessages {
    joinAck: {
        error?: unknown; errorType?: unknown; pin?: unknown; name?: unknown; gameId?: unknown; created?: unknown;
        // whether the big screen is connected: if it is, it sends where the game is
        bigScreen?: unknown;
    };
    remoteState: {state?: RemoteState};
}

const data: RemoteConfig = JSON.parse(document.body.dataset.config!);
const {lang, t} = data;

const PIN_PATTERN = /^\d{5}$/;
const HOST_PIN_PATTERN = /^[A-Za-z0-9]{4,32}$/;
const CONTROLLED_KEY = 'xphoot-remote-game';

const message = $('#message');
const connection = $('#connection');
const quizSelect = $<HTMLSelectElement>('#quiz');
const newHostPinInput = $<HTMLInputElement>('#newHostPin');
const gamePinInput = $<HTMLInputElement>('#gamePin');
const hostPinInput = $<HTMLInputElement>('#hostPin');
let controlled: Controlled | null = loadControlled(); // after a reload, the game this page controlled
let joined = !!controlled; // a reload or a reconnect joins again
let wasConnected = false;
let pendingStart: {hostPin: string; gameId: string} | null = null; // a game this page asked to start
let lastScreen = ''; // the big screen code of that game

const socket = createSocket<RemoteMessages>(data.wsUrl, {
    onOpen() {
        if (wasConnected) {
            connection.textContent = t.remote.reconnected;
        }
        wasConnected = true;
        if (joined) {
            join();
        }
    },
    onClose() {
        connection.textContent = t.remote.connectionLost;
    },
    handlers: {
        joinAck: handleJoinAck,
        remoteState: (msg) => showState(msg.state ?? {})
    }
});

for (const game of data.games) {
    quizSelect.add(new Option(game.name, game.id));
}

// The remote control link from the big screen has the game PIN: #pin=12345. Only the host PIN is left.
const linked = new URLSearchParams(location.hash.substring(1)).get('pin') ?? '';
if (PIN_PATTERN.test(linked)) {
    gamePinInput.value = linked;
    hide($('#startForm'));
    hostPinInput.focus();
} else {
    quizSelect.focus();
}

$('#startForm').addEventListener('submit', (event) => {
    event.preventDefault();
    clearInvalid();
    const hostPin = newHostPinInput.value.trim();
    if (!quizSelect.value) {
        invalid(quizSelect, t.remote.quizMissing);
    } else if (!HOST_PIN_PATTERN.test(hostPin)) {
        invalid(newHostPinInput, t.host.hostPinMissing);
    } else if (!socket.send({
        action: 'join', role: 'control', gameId: quizSelect.value, hostPin, hostKey: newHostKey(), screen: (lastScreen = newScreenCode())
    })) {
        showError(t.remote.notConnected);
    } else {
        pendingStart = {hostPin, gameId: quizSelect.value};
    }
});

$('#connectForm').addEventListener('submit', (event) => {
    event.preventDefault();
    clearInvalid();
    const pin = gamePinInput.value.trim();
    const hostPin = hostPinInput.value.trim();
    if (!PIN_PATTERN.test(pin)) {
        invalid(gamePinInput, t.remote.gamePinMissing);
    } else if (!HOST_PIN_PATTERN.test(hostPin)) {
        invalid(hostPinInput, hostPin ? t.host.hostPinWrong : t.remote.hostPinMissing);
    } else {
        controlled = {pin, hostPin};
        if (!join()) {
            showError(t.remote.notConnected);
        }
    }
});

$('#goButton').addEventListener('click', () => command('go'));
$('#pauseButton').addEventListener('click', () => command('pause'));
$('#nextButton').addEventListener('click', () => command('next'));
$('#muteButton').addEventListener('click', () => command('mute'));
$('#leaveButton').addEventListener('click', leave);


function join() {
    return !!controlled && socket.send({action: 'join', role: 'remote', pin: controlled.pin, hostPin: controlled.hostPin});
}

/**
 * Stops controlling the game, which goes on with its big screen, and shows the forms again: to host
 * another game, or control another one. Loading the page again closes the connection, so the server lets
 * the big screen know, and it shows its own buttons again.
 */
function leave() {
    forgetControlled();
    location.replace(location.pathname);
}

function command(name: string, nick?: string) {
    socket.send({action: 'remote', pin: controlled?.pin, command: name, nick});
}

function invalid(input: HTMLInputElement | HTMLSelectElement, text: string) {
    input.setAttribute('aria-invalid', 'true');
    if (input instanceof HTMLInputElement) {
        input.select();
    }
    input.focus();
    showError(text);
}

function clearInvalid() {
    for (const input of [quizSelect, newHostPinInput, gamePinInput, hostPinInput]) {
        input.removeAttribute('aria-invalid');
    }
}

function handleJoinAck(msg: RemoteMessages['joinAck']) {
    const starting = pendingStart;
    pendingStart = null;
    if (msg.error) {
        // e.g. the game ended while the phone slept: back to the forms
        joined = false;
        controlled = null;
        forgetControlled();
        hide($('#controlPanel'));
        show($('#connectPanel'));
        if (starting && msg.errorType === 'notConnected') {
            showError(t.remote.notConnected); // the start did not take: start again
        } else if (starting) {
            invalid(msg.errorType === 'wrongGame' ? quizSelect : newHostPinInput,
                msg.errorType === 'wrongGame' ? t.remote.quizMissing : t.host.hostPinMissing);
        } else if (msg.errorType === 'wrongHostPin') {
            invalid(hostPinInput, t.host.hostPinWrong);
        } else if (msg.errorType === 'locked') {
            showError(t.remote.locked);
        } else {
            invalid(gamePinInput, t.remote.noGame);
        }
        return;
    }
    const pin = String(msg.pin);
    if (starting && msg.created === true) {
        // this page started the game: the big screen joins it with the screen code
        controlled = {pin, hostPin: starting.hostPin, screen: lastScreen};
    }
    if (!controlled || controlled.pin !== pin) {
        return; // not the game asked for
    }
    joined = true;
    saveControlled(controlled);
    showError('');
    hide($('#connectPanel'));
    show($('#controlPanel'));
    $('#gameName').textContent = typeof msg.name === 'string' ? msg.name : '';
    $('#pin').textContent = pin;

    const screen = $('#screen');
    if (controlled.screen) {
        $<HTMLAnchorElement>('#screenLink').href = `${data.hostUrl}/${controlled.screen}`;
        show(screen);
    }
    if (msg.bigScreen === false) {
        showState({phase: 'noScreen'});
    }
}

function showError(text: string) {
    message.textContent = text;
}

/** Shows where the game is, and the buttons that make sense there. */
function showState(state: RemoteState) {
    const count = (value: unknown) => (Number.isInteger(value) && (value as number) >= 0 ? value as number : 0);
    const players = Array.isArray(state.players) ? state.players.filter((nick): nick is string => typeof nick === 'string') : [];
    const phase = String(state.phase);

    const status = {
        lobby: t.remote.lobby,
        question: format(t.remote.question, count(state.question), count(state.questions))
            + (count(state.answered) ? ` · ${format(t.remote.answered, count(state.answered), players.length)}` : ''),
        answers: t.remote.answers,
        scores: t.remote.scores,
        over: t.remote.over,
        noScreen: t.remote.noScreen
    }[phase] ?? '';
    $('#status').textContent = status;

    const lobby = phase === 'lobby';
    const goButton = $<HTMLButtonElement>('#goButton');
    goButton.hidden = !lobby;
    goButton.disabled = players.length === 0;

    const pauseButton = $<HTMLButtonElement>('#pauseButton');
    pauseButton.textContent = state.paused === true ? t.remote.resume : t.host.pause;
    pauseButton.setAttribute('aria-pressed', String(state.paused === true));
    pauseButton.disabled = state.canPause !== true;
    $<HTMLButtonElement>('#nextButton').disabled = state.canNext !== true;
    const muteButton = $<HTMLButtonElement>('#muteButton');
    muteButton.textContent = state.muted === true ? t.remote.unmute : t.host.mute;
    muteButton.setAttribute('aria-pressed', String(state.muted === true));
    // only during the questions, when the big screen is there to take them
    $('.controls').hidden = !['question', 'answers', 'scores'].includes(phase);
    const leaveButton = $('#leaveButton');
    leaveButton.textContent = phase === 'over' ? t.remote.newGame : t.remote.leave;
    leaveButton.classList.toggle('primary', phase === 'over');

    $('#lobby').hidden = !lobby;
    if (lobby) {
        $('#playersTitle').textContent = plural(lang, t.host.joined, players.length);
        $('#players').replaceChildren(...players.map((nick) => {
            const name = document.createElement('span');
            name.textContent = nick;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'remove';
            remove.textContent = '×';
            remove.setAttribute('aria-label', format(t.host.remove, nick));
            remove.addEventListener('click', () => command('remove', nick));
            const li = document.createElement('li');
            li.append(name, remove);
            return li;
        }));
    }
}

function saveControlled(game: Controlled) {
    try {
        sessionStorage.setItem(CONTROLLED_KEY, JSON.stringify(game));
    } catch {
        // storage unavailable: a reload asks again
    }
}

/**
 * The game this page controlled, after a reload or when going back to the page; a link to the page, e.g.
 * Host a game on the front page, always shows the forms.
 */
function loadControlled(): Controlled | null {
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (navigation?.type !== 'reload' && navigation?.type !== 'back_forward') {
        forgetControlled();
        return null;
    }
    try {
        const game = JSON.parse(sessionStorage.getItem(CONTROLLED_KEY) || 'null') as Controlled | null;
        return game && PIN_PATTERN.test(game.pin) && HOST_PIN_PATTERN.test(game.hostPin) ? game : null;
    } catch {
        return null;
    }
}

function forgetControlled() {
    try {
        sessionStorage.removeItem(CONTROLLED_KEY);
    } catch {
        // storage unavailable: nothing was saved
    }
}
