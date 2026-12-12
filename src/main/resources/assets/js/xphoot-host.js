import {$, $$, show, hide, showOnly, getJson, fadeVolume, createSocket, format, plural} from './xphoot-common.js';
import './xphoot-pwa.js';

const data = JSON.parse(document.body.dataset.config);
const role = 'host';
const {lang, t} = data;

const QUESTION_TIME = 20; // seconds to answer, unless the question sets its own
const MIN_QUESTION_TIME = 5;
const MAX_QUESTION_TIME = 240;
const SHOW_ANSWERS_TIME = 6;
const SHOW_QUESTION_SCORE_TIME = 5;
const SHOW_SCORE_TIME = 7;
const FADE_OUT_TIME = 2000;
const ALL_ANSWERED_GRACE_TIME = 2000; // ms to change an answer after everyone has answered

const COLORS = ['red', 'blue', 'green', 'yellow'];
const MUTED_KEY = 'xphoot-muted';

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
const SVG_NS = 'http://www.w3.org/2000/svg';

// Maps, not plain objects: a nick may be any text, also "__proto__" or "constructor"
let playerScores = new Map();
let playerAnswers = new Map(); // nick -> latest {answer, timeUsed}; players may change their answer
let playerQuestionScores = new Map();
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
let timer = null; // counts down to the next step of the game; pausing stops it
let closing = false; // everyone has answered; the question closes after a grace period
let paused = false;
let questionTime = QUESTION_TIME;

const progressBar = createProgressBar($('#progressbar'), $('#countdown .ring'));
const countdown = createCountdown($('#countdown'));
const waitingForPlayers = [...$('#joinStart').childNodes].map((node) => node.cloneNode(true)); // with its animated dots
const pauseButton = $('#pauseButton');
const muteButton = $('#muteButton');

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

pauseButton.addEventListener('click', togglePause);
$('#nextButton').addEventListener('click', next);
muteButton.addEventListener('click', () => setMuted(!questionAudio.muted));
setMuted(loadMuted());

document.addEventListener('keydown', (e) => {
    if ($('#hostControls').hidden || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, select, textarea')) {
        return;
    }
    const action = {p: togglePause, n: next, m: () => setMuted(!questionAudio.muted)}[e.key.toLowerCase()];
    if (action) {
        e.preventDefault();
        action();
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

function handleJoinAck(msg) {
    if (!game) {
        if (msg.errorType === 'wrongHostPin') {
            showSelectError(hostPin ? t.host.hostPinWrong : t.host.hostPinMissing);
            const input = $('#hostPin');
            show($('#hostPinField'));
            input.setAttribute('aria-invalid', 'true');
            input.select();
            input.focus();
        } else if (msg.error) {
            showSelectError(t.host.gameNotStarted);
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
    if ($('#startSelected').hidden) {
        $('#games').value = ''; // pick again; a game picked for the page stays picked
    }
}

function handlePlayerJoined(nick) {
    players.push(nick);

    if (currentQuestNum > 0 || questionOpen) {
        return; // joined after the start: counted, but the lobby is gone
    }
    const name = document.createElement('span');
    name.textContent = nick;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'removePlayer';
    remove.textContent = '×';
    remove.setAttribute('aria-label', format(t.host.remove, nick));
    remove.title = t.host.removeTitle;
    remove.addEventListener('click', () => {
        send({action: 'removePlayer', nick});
        handlePlayerRemoved(nick, li);
    });

    const li = document.createElement('li');
    li.append(name, remove);
    li.classList.add('fadeIn');
    $('#players').append(li);
    updateLobby();
}

function handlePlayerRemoved(nick, li) {
    players = players.filter((p) => p !== nick);
    li.remove();
    updateLobby();
    $('#joinStart').focus();
}

function updateLobby() {
    const count = players.length;
    $('#joinPlayersTitle').textContent = plural(lang, t.host.joined, count);
    $('#joinPlayersHeader').hidden = count === 0;

    const joinStart = $('#joinStart');
    if (count > 0) {
        joinStart.textContent = t.host.go;
        joinStart.classList.add('start-ready');
        joinStart.disabled = false;
    } else {
        joinStart.replaceChildren(...waitingForPlayers.map((node) => node.cloneNode(true)));
        joinStart.classList.remove('start-ready');
        joinStart.disabled = true;
    }
}

function handleQuizBegin() {
    show($('#hostControls'));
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

    questionTime = timeToAnswer(question);
    displayQuestionPanel(question);
    playerAnswers = new Map();
    playerQuestionScores = new Map();
    questionOpen = true;
    closing = false;

    startActionTimer(questionTime, sendQuestEnd);
    countdown.start(timer);
}

function handlePlayerAnswer({nick, answer, timeUsed, number}) {
    if (!questionOpen || !players.includes(nick) || !COLORS.includes(answer) || !getQuestion(currentQuestNum)[answer]) {
        return; // late, unknown or bogus answer
    }
    if (number != null && questionNumber != null && number !== questionNumber) {
        return; // meant for another question
    }
    // A changed answer replaces the previous one, and its time counts
    playerAnswers.set(nick, {answer, timeUsed: Number(timeUsed) || 0});
    showAnswerCount(totalAnswers());

    if (!closing && players.every((p) => playerAnswers.has(p))) {
        // everyone has answered: a short grace period, so the last one can still change it
        closing = true;
        progressBar.complete();
        countdown.stop();
        startActionTimer(ALL_ANSWERED_GRACE_TIME / 1000, sendQuestEnd);
    }
}

/** Scores the latest answer of each player once the question is over. */
function scoreAnswers() {
    const correctAnswer = getQuestion(currentQuestNum).answer;
    for (const [nick, {answer, timeUsed}] of playerAnswers) {
        const score = answer === correctAnswer ? calculateScore(timeUsed) : 0;
        playerQuestionScores.set(nick, score);
        playerScores.set(nick, (playerScores.get(nick) || 0) + score);
    }
}

/** How each player did, for their phones: {nick: {points, total, place}}. Equal totals share a place. */
function questionResults() {
    const totals = players.map((nick) => playerScores.get(nick) || 0);
    return Object.fromEntries(players.map((nick, i) => [nick, {
        points: playerQuestionScores.get(nick) || 0,
        total: totals[i],
        place: totals.filter((total) => total > totals[i]).length + 1
    }]));
}

function handleQuestEnded() {
    questionOpen = false;
    closing = false;

    if (questionAudioPlaying) {
        questionAudioPlaying = false;
        fadeVolume(questionAudio, 0, 2000);
        if (gameMusicPlaying) {
            fadeVolume(gameAudio, 1, 2000);
        }
    }

    displayCorrectAnswer(getQuestion(currentQuestNum));
    showAnswerChart(getQuestion(currentQuestNum));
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
    startActionTimer(SHOW_QUESTION_SCORE_TIME, () => {
        hide(pauseButton);
        hide($('#nextButton'));
        fadeOutScores().then(() => {
            displayScoreBoard(true);
            stopGameMusic();
        });
    });
}

// CONTROLS

/** Pauses or resumes the game: the countdown, the progress bar, the audio and, on phones, answering. */
function togglePause() {
    if (!timer && !paused) {
        return; // between steps, e.g. while the scores fade out
    }
    paused = !paused;
    pauseButton.setAttribute('aria-pressed', String(paused));
    $('#pausedBanner').hidden = !paused;
    if (questionOpen) {
        send({action: paused ? 'pause' : 'resume'});
    }
    if (paused) {
        timer?.pause();
        progressBar.pause();
        for (const audio of [questionAudio, gameAudio]) {
            audio.dataset.wasPlaying = String(!audio.paused);
            audio.pause();
        }
    } else {
        timer?.resume();
        progressBar.resume();
        for (const audio of [questionAudio, gameAudio]) {
            if (audio.dataset.wasPlaying === 'true') {
                audio.play().catch(console.error);
            }
        }
    }
}

/** Goes on to the next step at once: closes the question, or leaves the answers or scores. */
function next() {
    if (!timer) {
        return;
    }
    if (paused) {
        togglePause();
    }
    timer.finish();
}

function setMuted(muted) {
    questionAudio.muted = muted;
    gameAudio.muted = muted;
    muteButton.setAttribute('aria-pressed', String(muted));
    try {
        localStorage.setItem(MUTED_KEY, muted ? '1' : '');
    } catch {
        // storage unavailable; muted for this page only
    }
}

function loadMuted() {
    try {
        return localStorage.getItem(MUTED_KEY) === '1';
    } catch {
        return false;
    }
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
    $('.scoresHeaderText').textContent = t.host.scoreboard;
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
    progressBar.start(questionTime * 1000);
}

function displayAnswerGrid(question) {
    const grid = $('#answer-grid');
    grid.classList.remove('answer-grid-2', 'answer-grid-3', 'answer-grid-4');
    grid.classList.add(getLayoutClass(question));

    for (const color of COLORS) {
        const el = answerEls[color];
        el.hidden = !question[color];
        el.querySelector('span').textContent = question[color] || '';
        el.classList.remove('dimmed');
    }

    hide($('#answerChart'));
    show($('.answerCount'));
    showAnswerCount(0);
}

function showAnswerCount(count) {
    $('.answerCountValue').textContent = String(count);
    $('.answerCountLabel').textContent = new Intl.PluralRules(lang).select(count) === 'one' ? t.host.answers.one : t.host.answers.other;
}

/** Tones down the wrong answers; their text stays readable. */
function displayCorrectAnswer(question) {
    for (const color of COLORS) {
        answerEls[color].classList.toggle('dimmed', color !== question.answer);
    }
}

function displayScoreBoard(showTotalScores) {
    let title = t.host.questionScores;
    if (showTotalScores) {
        title = isMoreQuestions() ? t.host.scoreboard : t.host.finalScoreboard;
    }
    $('.scoresHeaderText').textContent = title;

    hide($('#questionPanel'));
    show($('#scoresPanel'));

    const list = $('#scoresPlayers > ul');
    list.replaceChildren();

    const sorted = players
        .map((nick) => ({
            nick,
            score: playerScores.get(nick) || 0,
            answerScore: playerQuestionScores.get(nick) || 0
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

/** A bar per answer with how many picked it; the right one is ticked. */
function showAnswerChart(question) {
    const counts = answerCounts();
    const most = Math.max(1, ...Object.values(counts));

    hide($('#questionImage'));
    imageRequest++; // a late image must not cover the chart

    const bars = COLORS.filter((color) => question[color]).map((color) => {
        const correct = color === question.answer;
        const li = document.createElement('li');
        li.className = `bar-${color}`;
        li.classList.toggle('correct', correct);
        li.style.setProperty('--share', String(counts[color] / most));

        const count = document.createElement('span');
        count.className = 'barCount';
        count.textContent = String(counts[color]);
        const bar = document.createElement('span');
        bar.className = 'bar';
        bar.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.className = 'barLabel';
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        const use = document.createElementNS(SVG_NS, 'use');
        use.setAttribute('href', `#shape-${color}`);
        svg.append(use);
        label.append(svg);
        const text = document.createElement('span');
        text.className = 'visually-hidden';
        const answer = `${t.shape[color]}: ${question[color]}`;
        text.textContent = correct ? format(t.host.rightAnswer, answer) : answer;
        label.append(text);
        if (correct) {
            const tick = document.createElement('span');
            tick.className = 'barTick';
            tick.setAttribute('aria-hidden', 'true');
            tick.textContent = '✓';
            label.append(tick);
        }
        li.append(count, bar, label);
        return li;
    });

    const chart = $('#answerChart');
    $('ul', chart).replaceChildren(...bars);
    const answered = totalAnswers();
    const everyone = Math.max(players.length, answered);
    $('figcaption', chart).textContent = answered === everyone
        ? t.host.everyoneAnswered
        : format(t.host.answeredOf, answered, everyone);
    // restart the bars' animation
    chart.classList.remove('grown');
    void chart.offsetWidth;
    chart.classList.add('grown');
    show(chart);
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
        showSelectError(t.host.notConnected);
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
    countdown.stop();
    hide($('#countdown'));
    scoreAnswers();
    send({action: 'questEnd', correctAnswer: getQuestion(currentQuestNum).answer, results: questionResults()});
    handleQuestEnded();
}

function sendShowScores() {
    send({action: 'showScores'});
    handleShowScores();
}

function sendQuizEnd() {
    // everyone who played, also those who never scored
    send({action: 'quizEnd', scores: Object.fromEntries(players.map((nick) => [nick, playerScores.get(nick) || 0]))});
    handleQuizEnd();
}

// UTILS

function answerCounts() {
    const counts = {red: 0, blue: 0, green: 0, yellow: 0};
    for (const {answer} of playerAnswers.values()) {
        counts[answer]++;
    }
    return counts;
}

function totalAnswers() {
    return playerAnswers.size;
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
 * Calls action after duration seconds, replacing the running countdown. The countdown can be paused,
 * resumed and finished early (see togglePause and next).
 */
function startActionTimer(duration, action) {
    timer?.stop();
    let remaining = duration * 1000;
    let startedAt = 0;
    let timeoutId = null;
    const self = {
        pause() {
            if (timeoutId !== null) {
                clearTimeout(timeoutId);
                timeoutId = null;
                remaining -= performance.now() - startedAt;
            }
        },
        resume() {
            if (timeoutId === null && timer === self) {
                startedAt = performance.now();
                timeoutId = setTimeout(self.finish, Math.max(0, remaining));
            }
        },
        stop() {
            self.pause();
            if (timer === self) {
                timer = null;
            }
        },
        /** Milliseconds until the action, also while paused. */
        timeLeft() {
            return Math.max(0, timeoutId === null ? remaining : remaining - (performance.now() - startedAt));
        },
        finish() {
            self.stop();
            action();
        }
    };
    timer = self;
    if (!paused) {
        self.resume();
    }
}

function loadGames() {
    if (data.hostPinRequired) {
        show($('#hostPinField'));
        const input = $('#hostPin');
        input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault(); // else the same Enter also opens the game list
                if ($('#startSelected').hidden) {
                    $('#games').focus();
                } else {
                    sendJoin($('#games').value);
                }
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

    // A game picked for this page (its preview, or ?game=): ready, but started only on request, so
    // a preview that reloads on every save does not open a game each time
    if (data.selectedGame) {
        select.value = data.selectedGame;
        const start = $('#startSelected');
        show(start);
        start.addEventListener('click', () => sendJoin(select.value));
        (data.hostPinRequired ? $('#hostPin') : start).focus();
    }
}

function getQuestion(questionNumber) {
    return game.questions[questionNumber];
}

function isMoreQuestions() {
    return game.questions.length > currentQuestNum;
}

/** Seconds to answer the question: its own time, or the default. */
function timeToAnswer(question) {
    const time = Math.round(Number(question.time));
    return time > 0 ? Math.min(Math.max(time, MIN_QUESTION_TIME), MAX_QUESTION_TIME) : QUESTION_TIME;
}

/** 1000 points for an answer right away, down to 500 at the last moment. */
function calculateScore(timeUsed) {
    const total = questionTime * 1000;
    const timeLeft = total - Math.min(Math.max(timeUsed, 0), total);
    return Math.ceil((timeLeft / total) * 500) + 500;
}

/** Seconds left of the question, from its timer, shown inside the ring (see createProgressBar). */
function createCountdown(element) {
    const value = $('.countdownValue', element);
    let intervalId = null;
    let questionTimer = null;
    const update = () => {
        const seconds = Math.ceil(questionTimer.timeLeft() / 1000);
        value.textContent = String(seconds);
        element.classList.toggle('ending', seconds <= 5);
    };
    return {
        start(timerToShow) {
            clearInterval(intervalId);
            questionTimer = timerToShow;
            update();
            show(element);
            intervalId = setInterval(update, 200);
        },
        /** Everyone answered or time is up: stops at zero. */
        stop() {
            clearInterval(intervalId);
            intervalId = null;
            value.textContent = '0';
            element.classList.remove('ending');
        }
    };
}

/** The bar across the top and the ring of the countdown, both running down the question's time. */
function createProgressBar(container, ring) {
    const bar = document.createElement('div');
    bar.className = 'progressbar-fill';
    container.append(bar);

    let animations = [];
    return {
        start(duration) {
            animations.forEach((a) => a.cancel());
            animations = [
                bar.animate([
                    {width: '0%', backgroundColor: '#51a8fa'},
                    {width: '100%', backgroundColor: '#b22222'}
                ], {duration, easing: 'ease-in-out', fill: 'forwards'}),
                // the ring runs down evenly, like the seconds inside it
                ring.animate([{strokeDashoffset: 0}, {strokeDashoffset: 100}], {duration, easing: 'linear', fill: 'forwards'})
            ];
        },
        complete() {
            animations.forEach((a) => a.finish());
        },
        pause() {
            animations.forEach((a) => a.pause());
        },
        resume() {
            animations.filter((a) => a.playState === 'paused').forEach((a) => a.play());
        },
        reset() {
            animations.forEach((a) => a.cancel());
            animations = [];
        }
    };
}
