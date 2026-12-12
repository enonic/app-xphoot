import {$, $$, show, hide, showOnly, getJson, fadeOpacity, fadeVolume, createSocket} from './xphoot-common.js';

const data = window.xphoot_data;
const role = 'master';

const QUESTION_TRANSITION_TIME = 20;
const SHOW_ANSWERS_TIME = 6;
const SHOW_QUESTION_SCORE_TIME = 5;
const SHOW_SCORE_TIME = 7;
const FADE_OUT_TIME = 2000;

const COLORS = ['red', 'blue', 'green', 'yellow'];
const PIE_COLORS = {red: '#B22222', blue: '#51a8fa', green: '#6fc040', yellow: '#cdd422', none: 'grey'};
const PIE_LABELS = {red: 'Red', blue: 'Blue', green: 'Green', yellow: 'Yellow', none: 'No answer'};

const answerEls = {
    red: $('#answerRed'),
    blue: $('#answerBlue'),
    green: $('#answerGreen'),
    yellow: $('#answerYellow')
};
const panels = $$('#scoresPanel, #questionPanel, #joinPanel, #selectPanel');
const questionAudio = $('#questionAudio');
const gameAudio = $('#gameAudio');

let game, gamePin;
let players = [];
let currentQuestNum = 0;
let playerScores = {};
let playerAnswered = {};
let playerQuestionScores = {};
let currentAnswers = emptyAnswers();
let questionAudioPlaying = false;
let gameMusicPlaying = false;

const progressBar = createProgressBar($('#progressbar'), QUESTION_TRANSITION_TIME * 1000);

const socket = createSocket(data.wsUrl, {
    onOpen() {
        if (game) {
            sendJoin(game.id);
        }
    },
    handlers: {
        joinAck: (msg) => {
            if (!game) {
                displayJoinPanel(msg);
            }
        },
        playerJoined: (msg) => handlePlayerJoined(msg.nick),
        questBegin: (msg) => handleShowQuestion(msg.question),
        playerAnswer: (msg) => handlePlayerAnswer(msg),
        questEnd: () => handleQuestEnded(),
        showScores: () => handleShowScores(),
        quizEnd: () => handleQuizEnd()
    }
});

loadGames();

$('#joinStart').addEventListener('click', () => {
    if (players.length > 0) {
        handleQuizBegin();
    }
});

$('#selectPanelLogo img').addEventListener('click', () => {
    if (document.fullscreenEnabled && !document.fullscreenElement) {
        document.body.requestFullscreen().catch(() => {
            // fullscreen refused, keep going in windowed mode
        });
    }
});

// HANDLERS

function handlePlayerJoined(nick) {
    players.push(nick);

    const li = document.createElement('li');
    li.textContent = nick;
    li.classList.add('fadeIn');
    $('#players').append(li);

    const count = players.length;
    $('#joinPlayersTitle').textContent = `${count} player${count > 1 ? 's' : ''} joined`;
    $('#joinPlayersHeader').style.display = 'flex';

    const joinStart = $('#joinStart');
    joinStart.textContent = 'Go!';
    joinStart.classList.add('start-ready');
}

function handleQuizBegin() {
    playGameMusic();
    sendQuestBegin();
}

function handleShowQuestion(question) {
    if (question.audio) {
        if (gameMusicPlaying) {
            fadeVolume(gameAudio, 0, 1000);
        }
        playQuestionAudio(question.audio);
    }

    displayQuestionPanel(question);
    currentAnswers = emptyAnswers();
    playerAnswered = {};
    playerQuestionScores = {};

    startActionTimer(QUESTION_TRANSITION_TIME, sendQuestEnd, () => {
        if (totalAnswers() === players.length) {
            progressBar.complete();
            setTimeout(sendQuestEnd, 500);
            return true; // cancel timer
        }
        return false;
    });
}

function handlePlayerAnswer({nick, answer, timeUsed}) {
    if (playerAnswered[nick] || !(answer in currentAnswers)) {
        return; // avoid double or bogus answers
    }
    if (getQuestion(currentQuestNum).answer === answer) {
        playerQuestionScores[nick] = calculateScore(timeUsed);
        playerScores[nick] = (playerScores[nick] || 0) + playerQuestionScores[nick];
    } else {
        playerQuestionScores[nick] = 0;
    }
    currentAnswers[answer]++;
    playerAnswered[nick] = true;
    $('.answerCount span').textContent = String(totalAnswers());
}

function handleQuestEnded() {
    if (questionAudioPlaying) {
        questionAudioPlaying = false;
        fadeVolume(questionAudio, 0, 2000);
        if (gameMusicPlaying) {
            fadeVolume(gameAudio, 1, 2000);
        }
    }

    displayCorrectAnswer(getQuestion(currentQuestNum));
    showAnswersPie();
    currentQuestNum++;

    startActionTimer(SHOW_ANSWERS_TIME, isMoreQuestions() ? sendShowScores : sendQuizEnd);
}

function handleShowScores() {
    displayScoreBoard(false);
    startActionTimer(SHOW_QUESTION_SCORE_TIME, () => {
        fadeOutScores().then(() => {
            displayScoreBoard(true);
            startActionTimer(SHOW_SCORE_TIME, sendQuestBegin);
        });
    });
}

function handleQuizEnd() {
    displayScoreBoard(false);
    setTimeout(() => {
        fadeOutScores().then(() => {
            displayScoreBoard(true);
            saveResults();
            stopGameMusic();
        });
    }, SHOW_QUESTION_SCORE_TIME * 1000);
}

// DISPLAY

function displayJoinPanel(msg) {
    game = msg.game;
    gamePin = msg.pin;

    showOnly(panels, $('#joinPanel'));
    $('#pin').textContent = msg.pin;
    displayJoinQrCode(msg.pin);
    $('.scoresHeaderText').textContent = 'Scoreboard';
}

function displayJoinQrCode(pin) {
    const figure = $('#joinQr');
    const img = $('img', figure);
    const url = new URL(data.qrCodeUrl, location.href);
    url.searchParams.set('pin', pin);
    url.searchParams.set('size', '600');
    img.onload = () => show(figure);
    img.onerror = () => hide(figure);
    img.src = url.href;
}

function displayQuestionPanel(question) {
    showOnly(panels, $('#questionPanel'));

    $('#questionText').textContent = question.question;

    const image = $('#questionImage');
    hide(image);
    if (question.image) {
        getJson(data.mediaServiceUrl, {imageId: question.image}).then((result) => {
            image.src = result.url;
            show(image);
        }).catch(console.error);
    }

    displayAnswerGrid(question);
    progressBar.start();
}

function displayAnswerGrid(question) {
    const grid = $('#answer-grid');
    grid.classList.remove('answer-grid-2', 'answer-grid-3', 'answer-grid-4');
    grid.classList.add(getLayoutClass(question));

    for (const color of COLORS) {
        const el = answerEls[color];
        el.style.display = question[color] ? '' : 'none';
        el.querySelector('span').textContent = question[color] || '';
        fadeOpacity(el, 1, 200);
    }

    hide($('.pieContainer'));
    show($('.answerCount'));
    $('.answerCount span').textContent = '0';
}

function displayCorrectAnswer(question) {
    for (const color of COLORS) {
        if (color !== question.answer) {
            fadeOpacity(answerEls[color], 0.2, 400);
        }
    }
}

function displayScoreBoard(showTotalScores) {
    let title = 'Question Scores';
    if (showTotalScores) {
        title = isMoreQuestions() ? 'Scoreboard' : 'Final Scoreboard';
    }
    $('.scoresHeaderText').textContent = title;

    hide($('#questionPanel'));
    show($('#scoresPanel'));

    const list = $('#scoresPlayers > ul');
    list.replaceChildren();

    const sorted = players
        .map((nick) => ({
            nick,
            score: playerScores[nick] || 0,
            answerScore: playerQuestionScores[nick] || 0
        }))
        .sort((a, b) => showTotalScores ? b.score - a.score : b.answerScore - a.answerScore);

    sorted.forEach((p, i) => {
        const name = document.createElement('span');
        name.textContent = p.nick;
        const value = document.createElement('span');
        value.textContent = String(showTotalScores ? p.score : p.answerScore);
        value.className = 'scoreValue';

        const li = document.createElement('li');
        li.append(name, value);
        li.classList.toggle('scoreWinner', i === 0);

        setTimeout(() => {
            list.append(li);
            li.classList.add('fadeIn');
        }, easeInOutCubic(i / sorted.length) * 1000);
    });
}

function fadeOutScores() {
    const items = $$('#scoresPlayers > ul > li');
    for (const li of items) {
        li.classList.remove('fadeIn', 'scoreWinner');
        li.classList.add('fadeOut');
    }
    return new Promise((resolve) => setTimeout(resolve, items.length ? FADE_OUT_TIME : 0))
        .then(() => $('#scoresPlayers > ul').replaceChildren());
}

function showAnswersPie() {
    const answered = totalAnswers();
    const counts = {...currentAnswers, none: Math.max(players.length, answered) - answered};
    const total = Object.values(counts).reduce((a, b) => a + b, 0);

    hide($('#questionImage'));

    // pie as a conic-gradient
    let offset = 0;
    const stops = [];
    for (const [key, count] of Object.entries(counts)) {
        if (count > 0) {
            const end = offset + count / total * 100;
            stops.push(`${PIE_COLORS[key]} ${offset}% ${end}%`);
            offset = end;
        }
    }
    const pie = $('.pie');
    pie.style.background = stops.length ? `conic-gradient(${stops.join(', ')})` : PIE_COLORS.none;
    // restart the "bake" animation
    pie.classList.remove('baked');
    void pie.offsetWidth;
    pie.classList.add('baked');

    const legend = $('.legend');
    legend.replaceChildren(...Object.entries(counts)
        .filter(([, count]) => count > 0)
        .map(([key, count]) => {
            const li = document.createElement('li');
            li.style.borderColor = PIE_COLORS[key];
            const label = document.createElement('em');
            label.textContent = PIE_LABELS[key];
            const value = document.createElement('span');
            value.textContent = String(count);
            li.append(label, value);
            return li;
        }));

    show($('.pieContainer'));
}

// AUDIO

function playQuestionAudio(audio) {
    let request;
    if (audio.trackId) {
        request = getJson(data.trackUrl, {trackId: audio.trackId});
    } else if (audio.audioId) {
        request = getJson(data.mediaServiceUrl, {audioId: audio.audioId});
    } else {
        return;
    }
    questionAudioPlaying = true;
    request.then((result) => {
        if (result.url) {
            questionAudio.src = result.url;
            startAudio(questionAudio, 1500);
        }
    }).catch(console.error);
}

function playGameMusic() {
    const musicUrl = data.games.find((g) => g.id === game.id)?.musicUrl;
    if (!musicUrl) {
        return;
    }
    gameAudio.src = musicUrl;
    gameMusicPlaying = true;
    startAudio(gameAudio, 1500);
}

function stopGameMusic() {
    if (gameMusicPlaying) {
        gameMusicPlaying = false;
        fadeVolume(gameAudio, 0, 5000).then(() => gameAudio.pause());
    }
}

function startAudio(audio, fadeTime) {
    audio.volume = 0;
    audio.play().catch(console.error);
    fadeVolume(audio, 1, fadeTime);
}

// SEND

function send(msg) {
    if (!msg.pin && gamePin) {
        msg.pin = gamePin;
    }
    socket.send(msg);
}

function sendJoin(gameId) {
    send({action: 'join', role, gameId});
}

function sendQuestBegin() {
    const {answer, ...question} = getQuestion(currentQuestNum);
    send({action: 'questBegin', question});
}

function sendQuestEnd() {
    progressBar.reset();
    send({action: 'questEnd', correctAnswer: getQuestion(currentQuestNum).answer});
}

function sendShowScores() {
    send({action: 'showScores'});
}

function sendQuizEnd() {
    send({action: 'quizEnd', scores: playerScores});
}

// UTILS

function emptyAnswers() {
    return {red: 0, blue: 0, green: 0, yellow: 0};
}

function totalAnswers() {
    return Object.values(currentAnswers).reduce((a, b) => a + b, 0);
}

function getLayoutClass(question) {
    let layout = 2;
    if (question.green) {
        layout = question.yellow ? 4 : 3;
    }
    return `answer-grid-${layout}`;
}

function easeInOutCubic(t) {
    return t < .5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1;
}

function saveResults() {
    const body = {
        description: game.name,
        game: game.id,
        players: Object.entries(playerScores).map(([nick, score]) => ({nick, score}))
    };

    fetch(data.saveGameUrl, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body)
    }).catch(console.error);
}

/**
 * Calls action after duration seconds. onTick is called every second before that
 * and may return true to cancel the timer.
 */
function startActionTimer(duration, action, onTick) {
    let tick = duration;
    const timerId = setInterval(() => {
        tick--;
        if (onTick && tick > 0 && onTick(tick)) {
            clearInterval(timerId);
            return;
        }
        if (tick === 0) {
            clearInterval(timerId);
            action();
        }
    }, 1000);
    return timerId;
}

function loadGames() {
    const select = $('#games');
    for (const g of data.games) {
        select.add(new Option(g.name, g.id));
    }
    select.addEventListener('change', (e) => {
        e.preventDefault();
        if (select.value) {
            sendJoin(select.value);
        }
    });
}

function getQuestion(questionNumber) {
    return game.questions[questionNumber];
}

function isMoreQuestions() {
    return game.questions.length > currentQuestNum;
}

function calculateScore(timeUsed) {
    const questionTime = QUESTION_TRANSITION_TIME * 1000;
    const timeLeft = questionTime - timeUsed;
    return Math.ceil((timeLeft / questionTime) * 500) + 500;
}

function createProgressBar(container, duration) {
    const bar = document.createElement('div');
    bar.className = 'progressbar-fill';
    container.append(bar);

    let animation;
    return {
        start() {
            animation?.cancel();
            animation = bar.animate([
                {width: '0%', backgroundColor: '#51a8fa'},
                {width: '100%', backgroundColor: '#b22222'}
            ], {duration, easing: 'ease-in-out', fill: 'forwards'});
        },
        complete() {
            animation?.finish();
        },
        reset() {
            animation?.cancel();
            animation = null;
        }
    };
}
