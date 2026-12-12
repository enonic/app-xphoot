import {$, $$, show, hide, showOnly, fadeOpacity, createSocket} from './xphoot-common.js';

const data = window.xphoot_data;
const role = 'player';

const COLORS = ['red', 'blue', 'green', 'yellow'];
const answerEls = {
    red: $('#answerRed'),
    blue: $('#answerBlue'),
    green: $('#answerGreen'),
    yellow: $('#answerYellow')
};
const panels = $$('#joinPanel, #readyPanel, #questStartPanel, #correctAnswerPanel, #wrongAnswerPanel, #quizEndPanel');
const pinInput = $('#pin');
const nickInput = $('#nick');

let gamePin, playerNick, sessionId;
let currentQuestion, currentAnswer, startTime;
let acceptingAnswers = false;

// A pin in the URL (e.g. from the QR code on the master screen) leaves only the nick to enter
const urlPin = new URLSearchParams(location.search).get('pin')?.trim();
if (urlPin) {
    pinInput.value = urlPin;
    hide(pinInput.closest('.joinElement'));
}

const socket = createSocket(data.wsUrl, {
    onOpen() {
        if (playerNick) {
            sendJoin(playerNick, gamePin, sessionId); // reconnect
        } else {
            show($('#joinPanel'));
            (urlPin ? nickInput : pinInput).focus();
        }
    },
    handlers: {
        joinAck: handleJoined,
        questBegin: (msg) => handleQuestionBegin(msg.question),
        questEnd: (msg) => handleQuestionEnded(msg.correctAnswer),
        quizEnd: (msg) => handleQuizEnd(msg.scores)
    }
});

const join = () => sendJoin(nickInput.value, pinInput.value);

$('#sendJoin').addEventListener('click', (e) => {
    e.preventDefault();
    join();
});

for (const input of [pinInput, nickInput]) {
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            join();
        }
    });
    input.addEventListener('input', () => input.classList.remove('invalid'));
}

for (const color of COLORS) {
    answerEls[color].addEventListener('click', () => handlePlayerAnswered(color));
}

// HANDLERS

function handleJoined(msg) {
    if (msg.error) {
        const input = msg.errorType === 'wrongPin' ? pinInput : msg.errorType === 'wrongNick' ? nickInput : null;
        if (input === pinInput) {
            show(pinInput.closest('.joinElement'));
        }
        if (input) {
            // restart the shake animation
            input.classList.remove('invalid');
            void input.offsetWidth;
            input.classList.add('invalid');
            input.focus();
        }
        return;
    }

    const isReconnect = !!sessionId;
    gamePin = msg.pin;
    sessionId = msg.sessionId;
    playerNick = msg.nick;
    if (isReconnect) {
        return;
    }
    $('#message').textContent = `${msg.nick} joined the game`;
    $('#readyNick').textContent = msg.nick;
    showOnly(panels, $('#readyPanel'));
}

function handleQuestionBegin(question) {
    currentAnswer = null;
    currentQuestion = question;

    layOutAnswerGrid();
    showOnly(panels, $('#questStartPanel'));

    for (const color of COLORS) {
        fadeOpacity(answerEls[color], 1, 200);
    }

    acceptingAnswers = true;
    startTime = performance.now();
}

function handlePlayerAnswered(color) {
    if (!acceptingAnswers) {
        return;
    }
    acceptingAnswers = false;
    currentAnswer = color;
    sendPlayerAnswer(color, Math.round(performance.now() - startTime));

    for (const other of COLORS) {
        if (other !== color) {
            fadeOpacity(answerEls[other], 0.2, 200);
        }
    }
}

function handleQuestionEnded(correctAnswer) {
    acceptingAnswers = false;
    showOnly(panels, currentAnswer === correctAnswer ? $('#correctAnswerPanel') : $('#wrongAnswerPanel'));
}

function handleQuizEnd(scores = {}) {
    const ranking = Object.entries(scores).sort(([, a], [, b]) => b - a);
    const place = ranking.findIndex(([nick]) => nick === playerNick) + 1;

    $('#playerPos').textContent = placeText(place);
    showOnly(panels, $('#quizEndPanel'));
}

function placeText(place) {
    switch (place) {
    case 0:
        return '';
    case 1:
        return 'You Won!';
    case 2:
        return 'Second place!';
    case 3:
        return 'Third place!';
    default:
        return `${place}th place`;
    }
}

// SEND

function send(msg) {
    if (!msg.pin && gamePin) {
        msg.pin = gamePin;
    }
    if (!msg.nick && playerNick) {
        msg.nick = playerNick;
    }
    socket.send(msg);
}

function sendJoin(nick, pin, reconnectId) {
    nick = nick?.trim() ?? '';
    pin = pin?.trim() ?? '';
    if (!pin || !nick) {
        return;
    }
    send({action: 'join', role, nick, pin, reconnectId});
}

function sendPlayerAnswer(answer, timeUsed) {
    send({action: 'playerAnswer', answer, timeUsed});
}

// DISPLAY

function layOutAnswerGrid() {
    let layout = 2;
    if (currentQuestion.green) {
        layout = currentQuestion.yellow ? 4 : 3;
    }

    const grid = $('#answer-grid');
    grid.classList.remove('answer-grid-2', 'answer-grid-3', 'answer-grid-4');
    grid.classList.add(`answer-grid-${layout}`);

    for (const color of COLORS) {
        answerEls[color].style.display = currentQuestion[color] ? '' : 'none';
    }
}
