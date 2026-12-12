import {$, show, hide, createSocket, format, plural} from './xphoot-common.js';
import type {PluralPhrases} from './xphoot-common.js';
import './xphoot-pwa.js';

/** The page config, from the remote controller. */
interface RemoteConfig {
    wsUrl: string;
    hostPinRequired: boolean;
    lang: string;
    t: {
        remote: Record<'connect' | 'waitingForHost' | 'badLink' | 'lobby' | 'question' | 'answers' | 'scores' | 'over'
            | 'resume' | 'unmute' | 'connectionLost' | 'reconnected', string> & {answered: string};
        host: {
            hostPinMissing: string;
            hostPinWrong: string;
            joined: PluralPhrases;
            remove: string;
            pause: string;
            mute: string;
        };
    };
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
    joinAck: {error?: unknown; errorType?: unknown; pin?: unknown; name?: unknown};
    remoteState: {state?: RemoteState};
}

const data: RemoteConfig = JSON.parse(document.body.dataset.config!);
const {lang, t} = data;

// The link from the host screen: #pin=12345&key=<host key>. The fragment never reaches the server.
const link = new URLSearchParams(location.hash.substring(1));
const pin = link.get('pin') ?? '';
const hostKey = link.get('key') ?? '';
const validLink = /^\d{5}$/.test(pin) && /^[A-Za-z0-9_-]{22}$/.test(hostKey);

const message = $('#message');
const connection = $('#connection');
const hostPinInput = $<HTMLInputElement>('#hostPin');
let hostPin = '';
let joined = false;
let wasConnected = false;

const socket = createSocket<RemoteMessages>(data.wsUrl, {
    onOpen() {
        if (wasConnected) {
            connection.textContent = t.remote.reconnected;
        }
        wasConnected = true;
        if (joined || (validLink && (!data.hostPinRequired || hostPin))) {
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

if (!validLink) {
    message.textContent = t.remote.badLink;
} else if (data.hostPinRequired) {
    show($('#hostPinForm'));
    hostPinInput.focus();
}

$('#hostPinForm').addEventListener('submit', (event) => {
    event.preventDefault();
    hostPin = hostPinInput.value.trim();
    hostPinInput.removeAttribute('aria-invalid');
    if (!hostPin) {
        showError(t.host.hostPinMissing);
    } else {
        join();
    }
});

$('#goButton').addEventListener('click', () => command('go'));
$('#pauseButton').addEventListener('click', () => command('pause'));
$('#nextButton').addEventListener('click', () => command('next'));
$('#muteButton').addEventListener('click', () => command('mute'));

function join() {
    socket.send({action: 'join', role: 'remote', pin, hostKey, hostPin});
}

function command(name: string, nick?: string) {
    socket.send({action: 'remote', pin, command: name, nick});
}

function handleJoinAck(msg: RemoteMessages['joinAck']) {
    if (msg.errorType === 'wrongHostPin') {
        show($('#hostPinForm'));
        hostPinInput.setAttribute('aria-invalid', 'true');
        hostPinInput.select();
        showError(hostPin ? t.host.hostPinWrong : t.host.hostPinMissing);
        return;
    }
    if (msg.error) {
        joined = false;
        hide($('#controlPanel'));
        show($('#connectPanel'));
        hide($('#hostPinForm'));
        showError(t.remote.badLink);
        return;
    }
    joined = true;
    hide($('#connectPanel'));
    show($('#controlPanel'));
    $('#gameName').textContent = typeof msg.name === 'string' ? msg.name : '';
    $('#pin').textContent = pin;
    if (!$('#status').textContent) {
        $('#status').textContent = t.remote.waitingForHost; // until the host screen tells where the game is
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
        over: t.remote.over
    }[phase] ?? t.remote.waitingForHost;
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
    $('.controls').hidden = lobby || phase === 'over';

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
