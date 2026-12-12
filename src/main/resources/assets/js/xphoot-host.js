import {$, $$, show, hide, showOnly, getJson, fadeOpacity, fadeVolume, createSocket} from './xphoot-common.js';
import './xphoot-pwa.js';

const data = JSON.parse(document.body.dataset.config);
const role = 'host';

const QUESTION_TRANSITION_TIME = 20;
const SHOW_ANSWERS_TIME = 6;
const SHOW_QUESTION_SCORE_TIME = 5;
const SHOW_SCORE_TIME = 7;
const FADE_OUT_TIME = 2000;
const ALL_ANSWERED_GRACE_TIME = 2000; // ms to change an answer after everyone has answered

const COLORS = ['red', 'blue', 'green', 'yellow'];
const PIE_COLORS = {red: '#b22222', blue: '#1f6fbf', green: '#2e7d32', yellow: '#cdd422', none: 'grey'};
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
let playerAnswers = {}; // nick -> latest {answer, timeUsed}; players may change their answer
let playerQuestionScores = {};
let questionOpen = false;
let questionNumber; // number of the question on screen, from 1
let quizOver = false;
let imageRequest = 0; // the latest question image request; older ones are ignored
const imageUrls = new Map(); // image id and height -> promise of its URL; fetched ahead of its question
// Game messages wait while the connection is down, and are sent once the server has the host back
let inGame = false;
let unsent = [];
let hostPin = ''; // kept for rejoining after a lost connection
let questionAudioPlaying = false;
let gameMusicPlaying = false;

const progressBar = createProgressBar($('#progressbar'), QUESTION_TRANSITION_TIME * 1000);

// The host runs the game: it moves on by itself and tells the server, which passes it on to the
// players. It does not wait for its own messages to come back, so a lost one cannot stop the game.
const socket = createSocket(data.wsUrl, {
    onOpen() {
        if (game && !quizOver) {
            socket.send({action: 'join', role, gameId: game.id, pin: gamePin, hostPin}); // reconnect
        }
    },
    onClose() {
        inGame = false;
    },
    handlers: {
        joinAck: handleJoinAck,
        playerJoined: (msg) => handlePlayerJoined(msg.nick),
        playerAnswer: (msg) => handlePlayerAnswer(msg)
    }
});

loadGames();

$('#joinStart').addEventListener('click', (event) => {
    if (players.length > 0) {
        event.currentTarget.disabled = true;
        handleQuizBegin();
    }
});

$('#reload').addEventListener('click', () => location.reload());

$('#selectPanelLogo img').addEventListener('click', () => {
    if (document.fullscreenEnabled && !document.fullscreenElement) {
        document.body.requestFullscreen().catch(() => {
            // fullscreen refused, keep going in windowed mode
        });
    }
});

// HANDLERS

function handleJoinAck(msg) {
    if (!game) {
        if (msg.errorType === 'wrongHostPin') {
            showSelectError(msg.error);
            const input = $('#hostPin');
            show($('#hostPinField'));
            input.setAttribute('aria-invalid', 'true');
            input.select();
            input.focus();
        } else if (msg.error) {
            showSelectError('That game could not be started. Reload the page and pick a game again.');
        } else {
            displayJoinPanel(msg);
        }
    } else if (msg.pin === gamePin) {
        // back in the game after a lost connection
        inGame = true;
        const pending = unsent;
        unsent = [];
        pending.forEach(send);
    } else {
        // the server no longer has this game (e.g. after a restart) or its quiz: players cannot reach it either
        unsent = [];
        show($('#gameLost'));
    }
}

function showSelectError(text) {
    const error = $('#selectError');
    error.textContent = text;
    show(error);
    $('#games').value = '';
}

function handlePlayerJoined(nick) {
    players.push(nick);

    const li = document.createElement('li');
    li.textContent = nick;
    li.classList.add('fadeIn');
    $('#players').append(li);

    const count = players.length;
    $('#joinPlayersTitle').textContent = `${count} player${count > 1 ? 's' : ''} joined`;
    show($('#joinPlayersHeader'));

    const joinStart = $('#joinStart');
    joinStart.textContent = 'Go!';
    joinStart.classList.add('start-ready');
    joinStart.disabled = false;
}

function handleQuizBegin() {
    playGameMusic();
    sendQuestBegin();
}

function handleShowQuestion(question, number) {
    questionNumber = number;
    if (question.audio) {
        if (gameMusicPlaying) {
            fadeVolume(gameAudio, 0, 1000);
        }
        playQuestionAudio(question.audio);
    }

    displayQuestionPanel(question);
    playerAnswers = {};
    playerQuestionScores = {};
    questionOpen = true;

    startActionTimer(QUESTION_TRANSITION_TIME, sendQuestEnd, () => {
        if (totalAnswers() === players.length) {
            // short grace period, so the last player to answer can still change it
            progressBar.complete();
            setTimeout(sendQuestEnd, ALL_ANSWERED_GRACE_TIME);
            return true; // cancel timer
        }
        return false;
    });
}

function handlePlayerAnswer({nick, answer, timeUsed, number}) {
    if (!questionOpen || !players.includes(nick) || !COLORS.includes(answer) || !getQuestion(currentQuestNum)[answer]) {
        return; // late, unknown or bogus answer
    }
    if (number != null && questionNumber != null && number !== questionNumber) {
        return; // meant for another question
    }
    // A changed answer replaces the previous one, and its time counts
    playerAnswers[nick] = {answer, timeUsed: Number(timeUsed) || 0};
    $('.answerCount span').textContent = String(totalAnswers());
}

/** Scores the latest answer of each player once the question is over. */
function scoreAnswers() {
    const correctAnswer = getQuestion(currentQuestNum).answer;
    for (const [nick, {answer, timeUsed}] of Object.entries(playerAnswers)) {
        const score = answer === correctAnswer ? calculateScore(timeUsed) : 0;
        playerQuestionScores[nick] = score;
        playerScores[nick] = (playerScores[nick] || 0) + score;
    }
}

function handleQuestEnded() {
    if (!questionOpen) {
        return;
    }
    questionOpen = false;
    scoreAnswers();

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
    preloadQuestion(currentQuestNum); // while the answers and scores are shown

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
    quizOver = true;
    displayScoreBoard(false);
    setTimeout(() => {
        fadeOutScores().then(() => {
            displayScoreBoard(true);
            stopGameMusic();
        });
    }, SHOW_QUESTION_SCORE_TIME * 1000);
}

// DISPLAY

function displayJoinPanel(msg) {
    game = msg.game;
    gamePin = msg.pin;
    inGame = true;

    showOnly(panels, $('#joinPanel'));
    $('#pin').textContent = msg.pin;
    preloadQuestion(0); // while players join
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
    const request = ++imageRequest;
    if (question.image) {
        loadImage(question.image).then((url) => {
            if (request === imageRequest && questionOpen) {
                image.src = url;
                show(image);
            }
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
        el.hidden = !question[color];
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
    const counts = {...answerCounts(), none: Math.max(players.length, answered) - answered};
    const total = Object.values(counts).reduce((a, b) => a + b, 0);

    hide($('#questionImage'));
    imageRequest++; // a late image must not cover the pie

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

/** Fetches a question image's URL and the image itself, once per shown size. */
function loadImage(imageId) {
    const height = imageHeight();
    const key = `${imageId}@${height}`;
    if (!imageUrls.has(key)) {
        const request = getJson(data.mediaUrl, {imageId, height}).then(({url}) => {
            new Image().src = url; // into the browser cache
            return url;
        });
        request.catch(() => imageUrls.delete(key)); // try again next time
        imageUrls.set(key, request);
    }
    return imageUrls.get(key);
}

/** The height the question image is shown at, in device pixels (its CSS height also applies while hidden). */
function imageHeight() {
    return Math.round(parseFloat(getComputedStyle($('#questionImage')).height) * devicePixelRatio) || '';
}

function preloadQuestion(index) {
    const question = game.questions[index];
    if (question?.image) {
        loadImage(question.image).catch(() => undefined);
    }
}

// AUDIO

function playQuestionAudio(audio) {
    // the first source with something to play: a song, an old Spotify track, or an uploaded file
    const sources = [
        audio.songId && (() => getJson(data.songUrl, {songId: audio.songId})),
        audio.trackId && (() => getJson(data.trackUrl, {trackId: audio.trackId})),
        audio.audioId && (() => getJson(data.mediaUrl, {audioId: audio.audioId}))
    ].filter(Boolean);
    if (!sources.length) {
        return;
    }
    questionAudioPlaying = true;
    const tryNext = () => {
        const next = sources.shift();
        return next ? next().catch(() => ({})).then((result) => result.url || tryNext()) : null;
    };
    tryNext().then((url) => {
        if (url) {
            questionAudio.src = url;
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

/** Sends a game message, or keeps it until the game is rejoined if the connection is down. */
function send(msg) {
    msg.pin = gamePin;
    if (!inGame || !socket.send(msg)) {
        unsent.push(msg);
    }
}

function sendJoin(gameId) {
    hide($('#selectError'));
    hostPin = $('#hostPin').value.trim();
    if (!socket.send({action: 'join', role, gameId, hostPin})) {
        showSelectError('Not connected to the game server yet. Try again in a moment.');
    }
}

function sendQuestBegin() {
    const {answer, ...question} = getQuestion(currentQuestNum);
    const number = currentQuestNum + 1;
    send({action: 'questBegin', question, number});
    handleShowQuestion(question, number);
}

function sendQuestEnd() {
    if (!questionOpen) {
        return;
    }
    progressBar.reset();
    send({action: 'questEnd', correctAnswer: getQuestion(currentQuestNum).answer});
    handleQuestEnded();
}

function sendShowScores() {
    send({action: 'showScores'});
    handleShowScores();
}

function sendQuizEnd() {
    send({action: 'quizEnd', scores: playerScores});
    handleQuizEnd();
}

// UTILS

function answerCounts() {
    const counts = {red: 0, blue: 0, green: 0, yellow: 0};
    for (const {answer} of Object.values(playerAnswers)) {
        counts[answer]++;
    }
    return counts;
}

function totalAnswers() {
    return Object.keys(playerAnswers).length;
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
    if (data.hostPinRequired) {
        show($('#hostPinField'));
        const input = $('#hostPin');
        input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault(); // else the same Enter also opens the game list
                $('#games').focus();
            }
        });
    }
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
    const timeLeft = questionTime - Math.min(Math.max(timeUsed, 0), questionTime);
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
