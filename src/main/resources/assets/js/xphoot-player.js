import {$, $$, show, hide, showOnly, createSocket} from './xphoot-common.js';
import './xphoot-pwa.js';

const data = JSON.parse(document.body.dataset.config);
const role = 'player';

const COLORS = ['red', 'blue', 'green', 'yellow'];
const SHAPES = {red: 'Circle', blue: 'Square', green: 'Triangle', yellow: 'Cross'};
const STORAGE_KEY = 'xphoot-player';

const answerEls = Object.fromEntries(COLORS.map((color) => [color, $(`.answer[data-color="${color}"]`)]));
const panels = $$('main > .panel');
const pinInput = $('#pin');
const nickInput = $('#nick');
const joinButton = $('#sendJoin');
const message = $('#message');
const answerGrid = $('#answer-grid');
const answerStatus = $('#answerStatus');
const changeButton = $('#changeAnswer');
const connection = $('#connection');

let gamePin, playerNick, sessionId;
let currentQuestion, currentAnswer, answerTime, startTime;
// Numbers of the question on screen and of the last result shown (the host numbers them from 1)
let questionNumber = null, resultNumber = null;
let acceptingAnswers = false;
let paused = false, pausedAt = 0; // the host paused the open question
let answerUnsent = false; // the answer was picked while the connection was down
let currentPanel = null;
let wasDisconnected = false;

// A pin in the URL (e.g. from the QR code on the host screen) leaves only the nick to enter
const urlPin = new URLSearchParams(location.search).get('pin')?.trim();
if (urlPin) {
    pinInput.value = urlPin;
    hide($('#pinField'));
}

// Mobile browsers often reload tabs that were in the background; rejoin as the same player
restoreSession();

const socket = createSocket(data.wsUrl, {
    onOpen() {
        if (wasDisconnected) {
            setConnectionStatus('Reconnected');
            setTimeout(() => setConnectionStatus(''), 2000);
        }
        if (playerNick) {
            sendJoin(playerNick, gamePin, sessionId); // reconnect
        } else if (!currentPanel) {
            showJoinPanel();
        } else if (joinButton.disabled) {
            resetJoinButton(); // the connection dropped before the game answered; let the player try again
        }
    },
    onClose() {
        if (!wasDisconnected) {
            wasDisconnected = true;
            setConnectionStatus('Connection lost. Reconnecting…');
        }
    },
    handlers: {
        joinAck: handleJoined,
        questBegin: handleQuestionBegin,
        questEnd: handleQuestionEnded,
        pause: handlePause,
        resume: handleResume,
        removed: handleRemoved,
        quizEnd: (msg) => handleQuizEnd(msg.scores)
    }
});

$('#joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    join();
});

pinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        nickInput.focus();
    }
});

for (const input of [pinInput, nickInput]) {
    input.addEventListener('input', () => {
        input.removeAttribute('aria-invalid');
        if (!$$('[aria-invalid="true"]').length) {
            message.textContent = '';
        }
    });
}
pinInput.addEventListener('input', () => {
    pinInput.value = pinInput.value.replace(/\D/g, '');
});

for (const color of COLORS) {
    answerEls[color].addEventListener('click', () => handlePlayerAnswered(color));
}
changeButton.addEventListener('click', reopenAnswers);

keepScreenAwake();

// JOIN

function join() {
    const pin = pinInput.value.trim();
    const nick = nickInput.value.trim();

    if (!/^\d{5}$/.test(pin)) {
        return showJoinError(pinInput, 'Enter the 5-digit game PIN shown on the big screen.');
    }
    if (!nick) {
        return showJoinError(nickInput, 'Enter a nickname.');
    }
    if (!sendJoin(nick, pin)) {
        message.textContent = 'Not connected to the game server yet. Try again in a moment.';
        return;
    }
    joinButton.disabled = true;
    joinButton.textContent = 'Joining…';
}

function showJoinError(input, text) {
    resetJoinButton();
    if (input === pinInput) {
        show($('#pinField'));
    }
    input.setAttribute('aria-invalid', 'true');
    message.textContent = text;
    input.focus();
}

function resetJoinButton() {
    joinButton.disabled = false;
    joinButton.textContent = 'Join';
}

function showJoinPanel() {
    showPanel($('#joinPanel'));
    resetJoinButton();
    (urlPin && !pinInput.hasAttribute('aria-invalid') ? nickInput : pinInput).focus();
}

// HANDLERS

function handleJoined(msg) {
    if (msg.error) {
        if (sessionId) {
            // our game is gone; start over
            clearSession();
            showJoinPanel();
        }
        if (msg.errorType === 'removed') {
            clearSession();
            showJoinPanel();
            showRemoved();
        } else if (msg.errorType === 'wrongNick') {
            showJoinError(nickInput, 'That nickname is taken in this game. Try another one.');
        } else {
            showJoinError(pinInput, 'No game found with that PIN. Check the big screen and try again.');
        }
        return;
    }

    const isReconnect = !!sessionId;
    gamePin = msg.pin;
    sessionId = msg.sessionId;
    playerNick = msg.nick;
    saveSession();

    if (isReconnect && currentPanel && currentPanel !== $('#joinPanel')) {
        if (answerUnsent && questionNumber !== resultNumber) {
            sendPlayerAnswer(); // picked while offline and the question may still be open
        }
        return;
    }
    $('#readyNick').textContent = msg.nick;
    $('#readyText').textContent = isReconnect
        ? 'You are back in the game. Wait for the next question.'
        : 'Watch the big screen. The first question is coming up.';
    showPanel($('#readyPanel'));
}

/** The host took this player out of the game, e.g. for its nick. Joining again is up to them. */
function handleRemoved() {
    clearSession();
    nickInput.value = '';
    showJoinPanel();
    showRemoved();
}

function showRemoved() {
    message.textContent = 'The host removed you from the game. You can join again with another nickname.';
    nickInput.focus();
}

/** A new question, or the open one sent again after reconnecting (with the time already gone). */
function handleQuestionBegin({question, number = null, elapsed = 0}) {
    if (number !== null && number === questionNumber) {
        return; // still on screen, maybe already answered
    }
    questionNumber = number;
    currentAnswer = null;
    answerUnsent = false;
    paused = false;
    currentQuestion = question;

    $('#questionText').textContent = question.question || 'Pick an answer';
    answerStatus.textContent = '';
    layOutAnswerGrid();

    answerGrid.classList.remove('answered', 'changing');
    changeButton.hidden = true;
    for (const color of COLORS) {
        const el = answerEls[color];
        el.removeAttribute('aria-pressed');
        el.removeAttribute('aria-disabled');
        $('.answerText', el).textContent = question[color] || '';
    }

    showPanel($('#questStartPanel'));
    acceptingAnswers = true;
    startTime = performance.now() - elapsed;
}

/** The host paused the question: answers wait, and the clock stops. */
function handlePause({number = null}) {
    if (paused || currentPanel !== $('#questStartPanel') || (number !== null && number !== questionNumber)) {
        return;
    }
    paused = true;
    pausedAt = performance.now();
    answerGrid.classList.add('paused');
    changeButton.hidden = true;
    for (const color of COLORS) {
        answerEls[color].setAttribute('aria-disabled', 'true');
    }
    setStatus('Paused by the host');
}

function handleResume({number = null}) {
    if (!paused || (number !== null && number !== questionNumber)) {
        return;
    }
    paused = false;
    startTime += performance.now() - pausedAt; // the time paused does not count
    answerGrid.classList.remove('paused');
    if (currentAnswer && !acceptingAnswers) {
        lockAnswers();
        setStatus('Answer sent. Waiting for the others…', `You answered ${describeAnswer(currentAnswer)}.`);
    } else {
        for (const color of COLORS) {
            answerEls[color].removeAttribute('aria-disabled');
        }
        setStatus(currentAnswer ? 'Pick a new answer. Yours stays until you do.' : '');
    }
}

function handlePlayerAnswered(color) {
    if (!acceptingAnswers || paused) {
        return;
    }
    acceptingAnswers = false;
    if (color !== currentAnswer) {
        // a new or changed answer: its time is what counts
        currentAnswer = color;
        answerTime = Math.round(performance.now() - startTime);
        sendPlayerAnswer();
        navigator.vibrate?.(30);
    }
    lockAnswers();
    setStatus('Answer sent. Waiting for the others…', `You answered ${describeAnswer(color)}.`);
}

function lockAnswers() {
    answerGrid.classList.remove('changing');
    answerGrid.classList.add('answered');
    for (const color of COLORS) {
        answerEls[color].setAttribute('aria-disabled', 'true');
        if (color === currentAnswer) {
            answerEls[color].setAttribute('aria-pressed', 'true');
        } else {
            answerEls[color].removeAttribute('aria-pressed');
        }
    }
    changeButton.hidden = false;
}

/** Lets the player pick again; the previous answer stands until another one is picked. */
function reopenAnswers() {
    if (!currentAnswer || paused || currentPanel !== $('#questStartPanel')) {
        return;
    }
    acceptingAnswers = true;
    changeButton.hidden = true;
    answerGrid.classList.remove('answered');
    answerGrid.classList.add('changing');
    for (const color of COLORS) {
        answerEls[color].removeAttribute('aria-disabled');
    }
    setStatus('Pick a new answer. Yours stays until you do.', `Your answer is ${describeAnswer(currentAnswer)}.`);
    answerEls[currentAnswer].focus();
}

function handleQuestionEnded({correctAnswer, number = null, results}) {
    if (number !== null && number === resultNumber) {
        return; // result already shown
    }
    resultNumber = number;
    acceptingAnswers = false;
    paused = false;
    answerGrid.classList.remove('paused');
    changeButton.hidden = true;

    if ((number !== null && number !== questionNumber) || answerUnsent) {
        // the question went by while the phone was disconnected, or the answer never got through
        showPanel($('#missedPanel'));
        return;
    }
    const correct = currentAnswer === correctAnswer;
    const panel = correct ? $('#correctAnswerPanel') : $('#wrongAnswerPanel');

    let detail = '';
    if (!correct && currentQuestion && correctAnswer) {
        detail = currentAnswer
            ? `The right answer was ${describeAnswer(correctAnswer)}.`
            : `Time ran out. The right answer was ${describeAnswer(correctAnswer)}.`;
    }
    $('.result-detail', panel).textContent = detail;
    showStanding(panel, results?.[playerNick], results ? Object.keys(results).length : 0);
    showPanel(panel);
}

/** Points for the question and the place so far, as the host scored them. */
function showStanding(panel, result, players) {
    const points = $('.result-points', panel);
    const place = $('.result-place', panel);
    if (!result) {
        points.textContent = '';
        place.textContent = '';
        return;
    }
    points.textContent = result.points > 0 ? `+${result.points} points` : 'No points this time';
    place.textContent = result.place === 1
        ? (players > 1 ? 'You are in the lead!' : '')
        : `${ordinal(result.place)} place, ${result.total} points`;
}

function handleQuizEnd(scores = {}) {
    const ranking = Object.entries(scores).sort(([, a], [, b]) => b - a);
    const index = ranking.findIndex(([nick]) => nick === playerNick);
    const place = index + 1;
    const score = index >= 0 ? ranking[index][1] : 0;

    $('#playerPos').textContent = placeText(place, ranking.length);
    $('#playerScore').textContent = `${score} point${score === 1 ? '' : 's'}`;
    clearSession();
    showPanel($('#quizEndPanel'));
}

// SEND

function send(msg) {
    if (!msg.pin && gamePin) {
        msg.pin = gamePin;
    }
    if (!msg.nick && playerNick) {
        msg.nick = playerNick;
    }
    return socket.send(msg);
}

function sendJoin(nick, pin, reconnectId) {
    return send({action: 'join', role, nick, pin, reconnectId});
}

function sendPlayerAnswer() {
    answerUnsent = !send({action: 'playerAnswer', answer: currentAnswer, timeUsed: answerTime, number: questionNumber});
}

// DISPLAY

/** Shows a panel and moves focus to its heading so screen readers announce the change. */
function showPanel(panel) {
    showOnly(panels, panel);
    currentPanel = panel;
    const heading = $('h1', panel);
    if (panel.id !== 'joinPanel' && heading) {
        heading.focus({preventScroll: true});
    }
}

function layOutAnswerGrid() {
    let layout = 2;
    if (currentQuestion.green) {
        layout = currentQuestion.yellow ? 4 : 3;
    }
    answerGrid.classList.remove('answer-grid-2', 'answer-grid-3', 'answer-grid-4');
    answerGrid.classList.add(`answer-grid-${layout}`);

    for (const color of COLORS) {
        answerEls[color].hidden = !currentQuestion[color];
    }
}

/**
 * Short visible text, which always fits the answer bar, and details only screen readers announce
 * (sighted players see the chosen answer marked).
 */
function setStatus(text, detail = '') {
    const hidden = document.createElement('span');
    hidden.className = 'visually-hidden';
    hidden.textContent = detail ? ` ${detail}` : '';
    answerStatus.replaceChildren(text, hidden);
}

function describeAnswer(color) {
    const text = currentQuestion?.[color];
    return text ? `${SHAPES[color]}: ${text}` : SHAPES[color];
}

const ordinalRules = new Intl.PluralRules('en', {type: 'ordinal'});
const ordinalSuffix = {one: 'st', two: 'nd', few: 'rd', other: 'th'};

function placeText(place, players) {
    if (place === 0) {
        return '';
    }
    if (place === 1) {
        return 'You won!';
    }
    return `${ordinal(place)} place of ${players}`;
}

function ordinal(number) {
    return `${number}${ordinalSuffix[ordinalRules.select(number)]}`;
}

function setConnectionStatus(text) {
    connection.textContent = text;
    if (!text) {
        wasDisconnected = false;
    }
}

// SESSION

function saveSession() {
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify({pin: gamePin, nick: playerNick, sessionId}));
    } catch {
        // storage unavailable (private mode); reconnect only works while the page stays open
    }
}

function restoreSession() {
    try {
        const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null');
        if (saved?.pin && saved.nick && saved.sessionId && (!urlPin || urlPin === String(saved.pin))) {
            gamePin = saved.pin;
            playerNick = saved.nick;
            sessionId = saved.sessionId;
            nickInput.value = saved.nick;
        }
    } catch {
        // ignore unreadable storage
    }
}

function clearSession() {
    sessionId = undefined;
    playerNick = undefined;
    gamePin = undefined;
    try {
        sessionStorage.removeItem(STORAGE_KEY);
    } catch {
        // ignore
    }
}

// Keep the phone from going to sleep in the middle of a game
function keepScreenAwake() {
    if (!('wakeLock' in navigator)) {
        return;
    }
    let lock = null;
    const request = () => {
        if (document.visibilityState === 'visible' && !lock) {
            navigator.wakeLock.request('screen').then((l) => {
                lock = l;
                lock.addEventListener('release', () => {
                    lock = null;
                });
            }).catch(() => undefined);
        }
    };
    document.addEventListener('visibilitychange', request);
    // Some browsers only grant the lock after a user gesture
    document.addEventListener('pointerdown', request, {once: true});
    request();
}
