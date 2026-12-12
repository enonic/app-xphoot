import {$, $$, show, hide, showOnly, getJson, fadeVolume, createSocket, format, plural, newHostKey} from './xphoot-common.js';
import type {Color, PluralPhrases, Question, QuestionAudio} from './xphoot-common.js';
import './xphoot-pwa.js';

/** The page config, from the host controller. */
interface HostConfig {
    wsUrl: string;
    mediaUrl: string;
    songUrl: string;
    qrCodeUrl: string;
    /** The remote control page; the game PIN and host key go in its fragment. */
    remoteUrl: string;
    games: GameChoice[];
    /** The id of the game picked for the page, or ''. */
    selectedGame: string;
    /**
     * Opened from a big screen link, <host page>/<screen code>: the game a remote control started, for
     * this page to join as its host, or null if the code leads to no game that can start.
     */
    screen?: {pin: string; key: string; game: string} | null;
    lang: string;
    t: HostPhrases;
}

/** A game to pick from, with its music. */
interface GameChoice {
    id: string;
    name: string;
    musicUrl: string;
}

/** The phrases of the sections the page script uses (the template has them all). */
interface HostPhrases {
    host: {
        hostPinMissing: string;
        screenLinkGone: string;
        gameNotStarted: string;
        notConnected: string;
        go: string;
        joined: PluralPhrases;
        remove: string;
        removeTitle: string;
        rightAnswer: string;
        answers: {one: string; other: string};
        everyoneAnswered: string;
        answeredOf: string;
        questionScores: string;
        scoreboard: string;
        finalScoreboard: string;
        climbed: PluralPhrases;
    };
    shape: Record<Color, string>;
}

/** The game being played, as the server sends it when the host joins. */
interface Game {
    id: string;
    name: string;
    questions: Question[];
}

// Messages from the game server. They are untrusted: typed as the server sends them, but only what
// the handlers check can be relied on.
interface JoinAck {
    error?: unknown;
    errorType?: string;
    /** The game and its pin, unless there is an error. */
    pin: string;
    game: Game;
    /** When the host rejoins its game: everyone who joined, and where the game is. */
    players?: unknown;
    current?: QuestionState | null;
    remotes?: unknown;
}
interface QuestionState {
    number: unknown;
    open: unknown;
    elapsed: unknown;
    paused: unknown;
}
interface PlayerAnswer {
    nick: string;
    answer: Color;
    timeUsed?: unknown;
    number?: unknown;
}
interface HostMessages {
    joinAck: JoinAck;
    playerJoined: {nick: string};
    playerAnswer: PlayerAnswer;
    remoteJoined: {remotes?: unknown};
    remoteLeft: {remotes?: unknown};
    remote: {command?: unknown; nick?: unknown};
}

/** A message for the players of the game, passed on by the server. */
interface GameMessage {
    action: string;
    pin?: string;
    [key: string]: unknown;
}

/** What the music services answer: where to play a question's music, if anywhere. */
interface AudioUrl {
    url?: string;
}

/** The latest answer of a player to the open question. */
interface PlayerAnswerEntry {
    answer: Color;
    timeUsed: number;
}

/** How a player did on a question, for their phone. */
interface Result {
    points: number;
    total: number;
    place: number;
}

/**
 * The game as the host page left it, so that a reload goes on with it: kept in sessionStorage after
 * every step. Scores and answers are [nick, value] lists.
 */
interface SavedGame {
    gameId: string;
    pin: string;
    hostPin: string;
    hostKey: string;
    players: string[];
    scores: [string, number][];
    previousScores: [string, number][];
    answers: [string, PlayerAnswerEntry][];
    /** The index of the current question. */
    questNum: number;
    /** In the lobby, asking a question, or after one (its answers or the scores). */
    phase: 'lobby' | 'question' | 'closed';
}

/** The countdown to the next step of the game (see startActionTimer). */
interface ActionTimer {
    pause(): void;
    resume(): void;
    stop(): void;
    /** Milliseconds until the action, also while paused. */
    timeLeft(): number;
    finish(): void;
}

const data: HostConfig = JSON.parse(document.body.dataset.config!);
const role = 'host';
const {lang, t} = data;

const QUESTION_TIME = 20; // seconds to answer, unless the question sets its own
const MIN_QUESTION_TIME = 5;
const MAX_QUESTION_TIME = 240;
const SHOW_ANSWERS_TIME = 6;
const SHOW_QUESTION_SCORE_TIME = 5;
const SHOW_SCORE_TIME = 7;
const FADE_OUT_TIME = 2000;
// The scoreboard first shows the standings before the question, then moves to the new ones
const STANDINGS_CHANGE_DELAY = 2200; // ms: once the rows are in
const STANDINGS_CHANGE_TIME = 1200; // ms
const ALL_ANSWERED_GRACE_TIME = 2000; // ms to change an answer after everyone has answered

const COLORS: Color[] = ['red', 'blue', 'green', 'yellow'];
const MUTED_KEY = 'xphoot-muted';
const GAME_KEY = 'xphoot-host-game';
const HOST_KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const HOST_PIN_PATTERN = /^[A-Za-z0-9]{4,32}$/;

const answerEls: Record<Color, HTMLElement> = {
    red: $('#answerRed'),
    blue: $('#answerBlue'),
    green: $('#answerGreen'),
    yellow: $('#answerYellow')
};
const panels = $$('#scoresPanel, #questionPanel, #joinPanel, #selectPanel');
const questionAudio = $<HTMLAudioElement>('#questionAudio');
const gameAudio = $<HTMLAudioElement>('#gameAudio');

let game: Game | undefined, gamePin: string | undefined;
let players: string[] = [];
let currentQuestNum = 0;
const SVG_NS = 'http://www.w3.org/2000/svg';

// Maps, not plain objects: a nick may be any text, also "__proto__" or "constructor"
let playerScores = new Map<string, number>();
let playerAnswers = new Map<string, PlayerAnswerEntry>(); // nick -> latest {answer, timeUsed}; players may change their answer
let playerQuestionScores = new Map<string, number>();
// the totals before the last question, for the scoreboard to start from
let previousScores = new Map<string, number>();
let standingsTimer: ReturnType<typeof setTimeout> | undefined;
let questionOpen = false;
let questionNumber: number | undefined; // number of the question on screen, from 1
let quizOver = false;
let imageRequest = 0; // the latest question image request; older ones are ignored
const imageUrls = new Map<string, Promise<string>>(); // image id and height -> promise of its URL; fetched ahead of its question
// Game messages wait while the connection is down, and are sent once the server has the host back
let inGame = false;
let unsent: GameMessage[] = [];
let hostPin = ''; // kept for rejoining after a lost connection
let hostKey = ''; // the game's secret: for rejoining it after a reload
let remotes = 0; // remote controls connected; while there are any, this screen shows no buttons
let started = false; // past the lobby
const playerItems = new Map<string, HTMLLIElement>(); // the lobby's list, by nick
let questionAudioPlaying = false;
let gameMusicPlaying = false;
let timer: ActionTimer | null = null; // counts down to the next step of the game; pausing stops it
let closing = false; // everyone has answered; the question closes after a grace period
let paused = false;
let questionTime = QUESTION_TIME;
let saved = loadGame(); // a game to go on with after a reload, until the server answers
// The big screen link from a remote control that started the game
let screenLink = readScreenLink();

const progressBar = createProgressBar($('#progressbar'), $<SVGElement>('#countdown .ring'));
const countdown = createCountdown($('#countdown'));
const waitingForPlayers = [...$('#joinStart').childNodes].map((node) => node.cloneNode(true)); // with its animated dots
const pauseButton = $('#pauseButton');
const muteButton = $('#muteButton');

// The host runs the game: it moves on by itself and tells the server, which passes it on to the
// players. It does not wait for its own messages to come back, so a lost one cannot stop the game.
const socket = createSocket<HostMessages>(data.wsUrl, {
    onOpen() {
        if (game && !quizOver) {
            socket.send({action: 'join', role, gameId: game.id, pin: gamePin, hostPin, hostKey}); // reconnect
        } else if (screenLink) {
            socket.send({action: 'join', role, gameId: screenLink.game, pin: screenLink.pin, hostKey: screenLink.key});
        } else if (saved) {
            // after a reload
            socket.send({action: 'join', role, gameId: saved.gameId, pin: saved.pin, hostPin: saved.hostPin, hostKey: saved.hostKey});
        }
    },
    onClose() {
        inGame = false;
    },
    handlers: {
        joinAck: handleJoinAck,
        playerJoined: (msg) => handlePlayerJoined(msg.nick),
        playerAnswer: (msg) => handlePlayerAnswer(msg),
        remoteJoined: (msg) => setRemotes(msg.remotes),
        remoteLeft: (msg) => setRemotes(msg.remotes),
        remote: handleRemote
    }
});

loadGames();
if (data.screen === null) {
    showSelectError(t.host.screenLinkGone);
}

$('#joinStart').addEventListener('click', startQuiz);

$('#remoteButton').addEventListener('click', showRemoteDialog);
$('#remoteClose').addEventListener('click', () => $<HTMLDialogElement>('#remoteDialog').close());

$('#reload').addEventListener('click', () => {
    forgetGame(); // the game is lost: start over
    location.reload();
});

// Leaving a running game by mistake would stop it for everyone: the browser asks first.
// After a reload the page goes on with the game (see restoreGame).
addEventListener('beforeunload', (event) => {
    if (game && !quizOver && players.length) {
        event.preventDefault();
    }
});

pauseButton.addEventListener('click', togglePause);
$('#nextButton').addEventListener('click', next);
muteButton.addEventListener('click', () => setMuted(!questionAudio.muted));
setMuted(loadMuted());

document.addEventListener('keydown', (e) => {
    if ($('#hostControls').hidden || e.ctrlKey || e.metaKey || e.altKey
        || (e.target as Element).closest('input, select, textarea')) {
        return;
    }
    type KeyActions = Partial<Record<string, () => void>>;
    const action = ({p: togglePause, n: next, m: () => setMuted(!questionAudio.muted)} as KeyActions)[e.key.toLowerCase()];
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

function handleJoinAck(msg: JoinAck) {
    if (!game && screenLink) {
        // the big screen of a game started on a remote control
        const link = screenLink;
        screenLink = null;
        if (msg.error || msg.pin !== link.pin || msg.current) {
            showSelectError(t.host.screenLinkGone); // gone, or already running on another screen
            return;
        }
        hostKey = link.key;
        displayJoinPanel(msg);
        setRemotes(msg.remotes);
        joinedPlayers(msg).forEach(handlePlayerJoined);
        return;
    }
    if (!game) {
        const restoring = saved;
        saved = null;
        if (restoring && !msg.error && msg.pin === restoring.pin) {
            restoreGame(msg, restoring);
            return;
        }
        if (restoring) {
            forgetGame(); // gone from the server: start over
            hostKey = restoring.hostKey; // a new game has the key the page sent
            if (msg.error) {
                return; // pick a game as usual
            }
        }
        if (msg.errorType === 'wrongHostPin') {
            askForHostPin();
        } else if (msg.error) {
            showSelectError(t.host.gameNotStarted);
        } else {
            displayJoinPanel(msg);
        }
    } else if (msg.pin === gamePin) {
        // back in the game after a lost connection; players may have joined meanwhile
        inGame = true;
        setRemotes(msg.remotes);
        joinedPlayers(msg).filter((nick) => !players.includes(nick)).forEach(handlePlayerJoined);
        const pending = unsent;
        unsent = [];
        pending.forEach(send);
    } else {
        // the server no longer has this game (e.g. after a restart) or its quiz: players cannot reach it either
        unsent = [];
        show($('#gameLost'));
    }
}

function showSelectError(text: string) {
    const error = $('#selectError');
    error.textContent = text;
    show(error);
    if ($('#startSelected').hidden) {
        $<HTMLSelectElement>('#games').value = ''; // pick again; a game picked for the page stays picked
    }
}

function handlePlayerJoined(nick: string) {
    players.push(nick);
    saveGame();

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
    playerItems.set(nick, li);
    li.classList.add('fadeIn');
    $('#players').append(li);
    updateLobby();
}

function handlePlayerRemoved(nick: string, li: HTMLElement) {
    players = players.filter((p) => p !== nick);
    playerItems.delete(nick);
    saveGame();
    li.remove();
    updateLobby();
    $('#joinStart').focus();
}

function updateLobby() {
    const count = players.length;
    $('#joinPlayersTitle').textContent = plural(lang, t.host.joined, count);
    $('#joinPlayersHeader').hidden = count === 0;

    const joinStart = $<HTMLButtonElement>('#joinStart');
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

/** Go!: from the lobby to the first question, once someone has joined. */
function startQuiz() {
    if (started || players.length === 0) {
        return;
    }
    $<HTMLButtonElement>('#joinStart').disabled = true;
    handleQuizBegin();
}

function handleQuizBegin() {
    started = true;
    show($('#hostControls'));
    playGameMusic();
    sendQuestBegin();
}

/** Shows a question and starts its clock; after a reload, part of its time may be gone already. */
function handleShowQuestion(question: Question, number: number, elapsed = 0) {
    questionNumber = number;
    if (question.audio) {
        if (gameMusicPlaying) {
            fadeVolume(gameAudio, 0, 1000);
        }
        playQuestionAudio(question.audio);
    }

    questionTime = timeToAnswer(question);
    elapsed = Math.min(elapsed, questionTime * 1000);
    displayQuestionPanel(question, elapsed);
    playerAnswers = new Map();
    playerQuestionScores = new Map();
    questionOpen = true;
    closing = false;

    startActionTimer(questionTime - elapsed / 1000, sendQuestEnd);
    countdown.start(timer!);
    saveGame();
}

function handlePlayerAnswer({nick, answer, timeUsed, number}: PlayerAnswer) {
    if (!questionOpen || !players.includes(nick) || !COLORS.includes(answer) || !getQuestion(currentQuestNum)[answer]) {
        return; // late, unknown or bogus answer
    }
    if (number != null && questionNumber != null && number !== questionNumber) {
        return; // meant for another question
    }
    // A changed answer replaces the previous one, and its time counts
    playerAnswers.set(nick, {answer, timeUsed: Number(timeUsed) || 0});
    showAnswerCount(totalAnswers());
    saveGame();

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
    previousScores = new Map(playerScores);
    const correctAnswer = getQuestion(currentQuestNum).answer;
    for (const [nick, {answer, timeUsed}] of playerAnswers) {
        const score = answer === correctAnswer ? calculateScore(timeUsed) : 0;
        playerQuestionScores.set(nick, score);
        playerScores.set(nick, (playerScores.get(nick) || 0) + score);
    }
}

/** How each player did, for their phones: {nick: {points, total, place}}. Equal totals share a place. */
function questionResults(): Record<string, Result> {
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
    saveGame();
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
    forgetGame(); // the results are saved on the server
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
    sendRemoteState();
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

function setMuted(muted: boolean) {
    questionAudio.muted = muted;
    gameAudio.muted = muted;
    muteButton.setAttribute('aria-pressed', String(muted));
    sendRemoteState();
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

function displayJoinPanel(msg: JoinAck) {
    game = msg.game;
    gamePin = msg.pin;
    inGame = true;

    showOnly(panels, $('#joinPanel'));
    $('#pin').textContent = msg.pin;
    preloadQuestion(0); // while players join
    displayJoinQrCode(msg.pin);
    $('.scoresHeaderText').textContent = t.host.scoreboard;
    show($('#remoteButton'));
    saveGame();
}

function displayJoinQrCode(pin: string) {
    const figure = $('#joinQr');
    const img = $<HTMLImageElement>('img', figure);
    const url = new URL(data.qrCodeUrl, location.href);
    url.searchParams.set('pin', pin);
    url.searchParams.set('size', '600');
    img.onload = () => show(figure);
    img.onerror = () => hide(figure);
    img.src = url.href;
}

function displayQuestionPanel(question: Question, elapsed: number) {
    showOnly(panels, $('#questionPanel'));

    $('#questionText').textContent = question.question;

    const image = $<HTMLImageElement>('#questionImage');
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
    progressBar.start(questionTime * 1000, elapsed);
}

function displayAnswerGrid(question: Question) {
    const grid = $('#answer-grid');
    grid.classList.remove('answer-grid-2', 'answer-grid-3', 'answer-grid-4');
    grid.classList.add(getLayoutClass(question));

    for (const color of COLORS) {
        const el = answerEls[color];
        el.hidden = !question[color];
        el.querySelector('span')!.textContent = question[color] || '';
        el.classList.remove('dimmed');
    }

    hide($('#answerChart'));
    show($('.answerCount'));
    showAnswerCount(0);
}

function showAnswerCount(count: number) {
    $('.answerCountValue').textContent = String(count);
    $('.answerCountLabel').textContent = new Intl.PluralRules(lang).select(count) === 'one' ? t.host.answers.one : t.host.answers.other;
}

/** Tones down the wrong answers; their text stays readable. */
function displayCorrectAnswer(question: Question) {
    for (const color of COLORS) {
        answerEls[color].classList.toggle('dimmed', color !== question.answer);
    }
}

/** A player on the scoreboard: the score shown, and the total before the last question. */
interface ScoreRow {
    nick: string;
    score: number;
    before: number;
}

/**
 * The scores of the last question, or the totals. Once there were totals before, the totals come in
 * the standings before the question and then move to the new ones (see changeStandings).
 */
function displayScoreBoard(showTotalScores: boolean) {
    let title = t.host.questionScores;
    if (showTotalScores) {
        title = isMoreQuestions() ? t.host.scoreboard : t.host.finalScoreboard;
    }
    $('.scoresHeaderText').textContent = title;

    hide($('#questionPanel'));
    show($('#scoresPanel'));

    clearTimeout(standingsTimer);
    const list = $('#scoresPlayers > ul');
    list.replaceChildren();

    const rows: ScoreRow[] = players.map((nick) => ({
        nick,
        score: (showTotalScores ? playerScores.get(nick) : playerQuestionScores.get(nick)) || 0,
        before: previousScores.get(nick) || 0
    }));
    // equal scores keep the order the players joined in
    const sorted = [...rows].sort((a, b) => b.score - a.score);
    const changing = showTotalScores && rows.some((row) => row.before > 0)
        && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const shown = changing ? [...rows].sort((a, b) => b.before - a.before) : sorted;

    const items = new Map<string, HTMLLIElement>();
    shown.forEach((row, i) => {
        const name = document.createElement('span');
        name.textContent = row.nick;
        const value = document.createElement('span');
        value.textContent = String(changing ? row.before : row.score);
        value.className = 'scoreValue';

        const li = document.createElement('li');
        li.append(name, value);
        li.classList.toggle('scoreWinner', !changing && i === 0);
        items.set(row.nick, li);

        setTimeout(() => {
            list.append(li);
            li.classList.add('fadeIn');
        }, easeInOutCubic(i / shown.length) * 1000);
    });
    if (changing) {
        standingsTimer = setTimeout(() => changeStandings(list, items, shown, sorted), STANDINGS_CHANGE_DELAY);
    }
}

/**
 * Moves the rows from the standings before the question (shown) to the new ones (sorted): each row
 * slides to its new place while its total counts up, and players who climbed get a badge.
 */
function changeStandings(list: HTMLElement, items: Map<string, HTMLLIElement>, shown: ScoreRow[], sorted: ScoreRow[]) {
    const tops = new Map([...items].map(([nick, li]) => [nick, li.getBoundingClientRect().top]));
    for (const li of items.values()) {
        li.classList.remove('fadeIn'); // a moved element would play it again
    }
    list.append(...sorted.map((row) => items.get(row.nick)!));

    sorted.forEach((row, i) => {
        const li = items.get(row.nick)!;
        const offset = tops.get(row.nick)! - li.getBoundingClientRect().top;
        if (offset) {
            li.animate([{transform: `translateY(${offset}px)`}, {transform: 'none'}],
                {duration: STANDINGS_CHANGE_TIME, easing: 'ease-in-out'});
        }
        countUp(li.querySelector<HTMLElement>('.scoreValue')!, row.before, row.score, STANDINGS_CHANGE_TIME);
        li.classList.toggle('scoreWinner', i === 0);

        const climbed = shown.indexOf(row) - i;
        if (climbed > 0) {
            const badge = document.createElement('span');
            badge.className = 'rankChange';
            badge.setAttribute('aria-hidden', 'true');
            badge.textContent = `▲ ${climbed}`;
            const text = document.createElement('span');
            text.className = 'visually-hidden';
            text.textContent = plural(lang, t.host.climbed, climbed);
            li.querySelector('span')!.after(badge, text);
        }
    });
}

/** Counts the number in element up (or down) from one value to another. */
function countUp(element: HTMLElement, from: number, to: number, duration: number) {
    const start = performance.now();
    const step = (now: number) => {
        const progress = Math.min(1, (now - start) / duration);
        element.textContent = String(Math.round(from + (to - from) * easeInOutCubic(progress)));
        if (progress < 1) {
            requestAnimationFrame(step);
        }
    };
    requestAnimationFrame(step);
}

function fadeOutScores() {
    clearTimeout(standingsTimer);
    const items = $$('#scoresPlayers > ul > li');
    for (const li of items) {
        li.classList.remove('fadeIn', 'scoreWinner');
        li.classList.add('fadeOut');
    }
    return new Promise((resolve) => setTimeout(resolve, items.length ? FADE_OUT_TIME : 0))
        .then(() => $('#scoresPlayers > ul').replaceChildren());
}

/** A bar per answer with how many picked it; the right one is ticked. */
function showAnswerChart(question: Question) {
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
function loadImage(imageId: string) {
    const height = imageHeight();
    const key = `${imageId}@${height}`;
    if (!imageUrls.has(key)) {
        const request = getJson<{url: string}>(data.mediaUrl, {imageId, height}).then(({url}) => {
            new Image().src = url; // into the browser cache
            return url;
        });
        request.catch(() => imageUrls.delete(key)); // try again next time
        imageUrls.set(key, request);
    }
    return imageUrls.get(key)!;
}

/** The height the question image is shown at, in device pixels (its CSS height also applies while hidden). */
function imageHeight() {
    return Math.round(parseFloat(getComputedStyle($('#questionImage')).height) * devicePixelRatio) || '';
}

function preloadQuestion(index: number) {
    const question = game!.questions[index];
    if (question?.image) {
        loadImage(question.image).catch(() => undefined);
    }
}

// AUDIO

function playQuestionAudio(audio: QuestionAudio) {
    // the first source with something to play: an Apple Music song, a Deezer song, or an uploaded file
    const sources = [
        audio.songId && (() => getJson<AudioUrl>(data.songUrl, {songId: audio.songId!})),
        audio.deezerId && (() => getJson<AudioUrl>(data.songUrl, {deezerId: audio.deezerId!})),
        audio.audioId && (() => getJson<AudioUrl>(data.mediaUrl, {audioId: audio.audioId!}))
    ].filter(Boolean);
    if (!sources.length) {
        return;
    }
    questionAudioPlaying = true;
    const tryNext = (): Promise<string | null | undefined> | null => {
        const next = sources.shift();
        return next ? next().catch((): AudioUrl => ({})).then((result) => result.url || tryNext()) : null;
    };
    tryNext()!.then((url) => {
        if (url) {
            questionAudio.src = url;
            startAudio(questionAudio, 1500);
        }
    }).catch(console.error);
}

function playGameMusic() {
    const musicUrl = data.games.find((g) => g.id === game!.id)?.musicUrl;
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

function startAudio(audio: HTMLMediaElement, fadeTime: number) {
    audio.volume = 0;
    audio.play().catch(console.error);
    fadeVolume(audio, 1, fadeTime);
}

// SEND

/** Sends a game message, or keeps it until the game is rejoined if the connection is down. */
function send(msg: GameMessage) {
    msg.pin = gamePin;
    if (!inGame || !socket.send(msg)) {
        unsent.push(msg);
    }
}

/** Starts the game, once the host has picked a PIN for it. */
function sendJoin(gameId: string) {
    hide($('#selectError'));
    hostPin = $<HTMLInputElement>('#hostPin').value.trim();
    if (!HOST_PIN_PATTERN.test(hostPin)) {
        askForHostPin();
        return;
    }
    hostKey = newHostKey();
    if (!socket.send({action: 'join', role, gameId, hostPin, hostKey})) {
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
    const counts: Record<Color, number> = {red: 0, blue: 0, green: 0, yellow: 0};
    for (const {answer} of playerAnswers.values()) {
        counts[answer]++;
    }
    return counts;
}

function totalAnswers() {
    return playerAnswers.size;
}

function getLayoutClass(question: Question) {
    let layout = 2;
    if (question.green) {
        layout = question.yellow ? 4 : 3;
    }
    return `answer-grid-${layout}`;
}

function easeInOutCubic(t: number) {
    return t < .5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1;
}

/**
 * Calls action after duration seconds, replacing the running countdown. The countdown can be paused,
 * resumed and finished early (see togglePause and next).
 */
function startActionTimer(duration: number, action: () => void) {
    timer?.stop();
    let remaining = duration * 1000;
    let startedAt = 0;
    let timeoutId: number | null = null;
    const self: ActionTimer = {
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
    sendRemoteState(); // what the remote controls can do has changed
}

// REMOTE CONTROL

function showRemoteDialog() {
    if (!gamePin) {
        return;
    }
    const url = `${data.remoteUrl}#pin=${gamePin}`;
    const link = $<HTMLAnchorElement>('#remoteLink');
    link.href = url;
    link.textContent = url;
    const qr = new URL(data.qrCodeUrl, location.href);
    qr.searchParams.set('pin', gamePin);
    qr.searchParams.set('remote', 'true');
    qr.searchParams.set('size', '600');
    $<HTMLImageElement>('#remoteQr').src = qr.href;
    $<HTMLDialogElement>('#remoteDialog').showModal();
}

/** How many remote controls are connected: with any, this screen shows no buttons. */
function setRemotes(count: unknown) {
    remotes = Number.isInteger(count) && (count as number) > 0 ? count as number : 0;
    document.body.classList.toggle('remote-controlled', remotes > 0);
    if (remotes > 0) {
        const dialog = $<HTMLDialogElement>('#remoteDialog');
        if (dialog.open) {
            dialog.close();
        }
        sendRemoteState();
    }
}

/** A command from a remote control: the same as the buttons and keys here. */
function handleRemote({command, nick}: HostMessages['remote']) {
    if (!game || quizOver) {
        return;
    }
    if (command === 'go') {
        startQuiz();
    } else if (command === 'pause') {
        togglePause();
    } else if (command === 'next') {
        next();
    } else if (command === 'mute') {
        setMuted(!questionAudio.muted);
    } else if (command === 'remove' && !started && typeof nick === 'string' && playerItems.has(nick)) {
        send({action: 'removePlayer', nick});
        handlePlayerRemoved(nick, playerItems.get(nick)!);
    }
}

/** Tells the remote controls where the game is, so they show the buttons that make sense. */
function sendRemoteState() {
    if (remotes === 0 || !game) {
        return;
    }
    let phase = 'lobby';
    if (quizOver) {
        phase = 'over';
    } else if (questionOpen) {
        phase = 'question';
    } else if (started) {
        phase = $('#scoresPanel').hidden ? 'answers' : 'scores';
    }
    send({
        action: 'remoteState',
        state: {
            phase,
            question: questionNumber ?? 0,
            questions: game.questions.length,
            answered: questionOpen ? totalAnswers() : 0,
            players,
            paused,
            muted: questionAudio.muted,
            canPause: !!timer || paused,
            canNext: !!timer
        }
    });
}

/**
 * The big screen link from the remote control that started the game, once: the code leaves the
 * address at once, as the big screen is on show.
 */
function readScreenLink() {
    if (data.screen === undefined) {
        return null;
    }
    const link = data.screen;
    history.replaceState(null, '', location.pathname.replace(/\/[^/]*$/, '')); // <host page>/<code> -> <host page>
    return link && /^\d{5}$/.test(link.pin) && HOST_KEY_PATTERN.test(link.key) && data.games.some((g) => g.id === link.game)
        ? link
        : null;
}

// AFTER A RELOAD

/**
 * Goes on with the game the page had before it was reloaded. The server keeps the game running while
 * the host is away, and tells who joined and where the game is: an open question goes on with the
 * time it has left; after a question the game goes on with the scores, or ends after the last one.
 * Answers that came in while the page was away are lost; players can still change theirs.
 */
function restoreGame(msg: JoinAck, restoring: SavedGame) {
    hostPin = restoring.hostPin;
    hostKey = restoring.hostKey;
    displayJoinPanel(msg);
    setRemotes(msg.remotes);
    // the players in the order they joined, also those who joined while the page was away
    const joined = [...restoring.players, ...joinedPlayers(msg).filter((nick) => !restoring.players.includes(nick))];
    playerScores = new Map(restoring.scores);
    previousScores = new Map(restoring.previousScores);

    if (restoring.phase === 'lobby') {
        joined.forEach(handlePlayerJoined);
        return;
    }
    players = joined;
    started = true;
    currentQuestNum = Math.min(restoring.questNum, game!.questions.length);
    saveGame();
    show($('#hostControls'));
    playGameMusic();

    const current = msg.current;
    const number = currentQuestNum + 1;
    if (restoring.phase === 'question' && current?.open === true && current.number === number) {
        const {answer, ...question} = getQuestion(currentQuestNum);
        handleShowQuestion(question, number, Math.max(0, Number(current.elapsed)) || 0);
        playerAnswers = new Map(restoring.answers.filter(([nick, entry]) => players.includes(nick)
            && COLORS.includes(entry?.answer) && Number.isFinite(entry.timeUsed)));
        showAnswerCount(totalAnswers());
        saveGame();
        if (current.paused === true) {
            togglePause();
        }
    } else if (restoring.phase === 'question') {
        sendQuestBegin(); // the server never got it: ask it now
    } else if (isMoreQuestions()) {
        showOnly(panels, $('#scoresPanel'));
        displayScoreBoard(true);
        startActionTimer(SHOW_SCORE_TIME, sendQuestBegin);
    } else {
        showOnly(panels, $('#scoresPanel'));
        sendQuizEnd();
    }
}

/** The nicks the server sent with a rejoin. */
function joinedPlayers(msg: JoinAck) {
    return Array.isArray(msg.players) ? msg.players.filter((nick): nick is string => typeof nick === 'string') : [];
}

function saveGame() {
    sendRemoteState();
    if (!game || !gamePin || quizOver) {
        return;
    }
    const state: SavedGame = {
        gameId: game.id,
        pin: gamePin,
        hostPin,
        hostKey,
        players,
        scores: [...playerScores],
        previousScores: [...previousScores],
        answers: questionOpen ? [...playerAnswers] : [],
        questNum: currentQuestNum,
        phase: questionOpen ? 'question' : currentQuestNum === 0 ? 'lobby' : 'closed'
    };
    try {
        sessionStorage.setItem(GAME_KEY, JSON.stringify(state));
    } catch {
        // storage unavailable: a reload starts over
    }
}

/** The game saved by this tab, if it is still one of the games on the page. */
function loadGame(): SavedGame | null {
    try {
        const state = JSON.parse(sessionStorage.getItem(GAME_KEY) || 'null') as SavedGame | null;
        const valid = state && typeof state === 'object' && data.games.some((g) => g.id === state.gameId)
            && /^\d{5}$/.test(state.pin) && typeof state.hostPin === 'string' && HOST_KEY_PATTERN.test(state.hostKey)
            && Array.isArray(state.players) && state.players.every((nick) => typeof nick === 'string')
            && [state.scores, state.previousScores, state.answers].every(isEntries)
            && Number.isInteger(state.questNum) && state.questNum >= 0
            && ['lobby', 'question', 'closed'].includes(state.phase);
        return valid ? state : null;
    } catch {
        return null;
    }
}

/** A list of [key, value] pairs, as a Map takes them. */
function isEntries(value: unknown) {
    return Array.isArray(value) && value.every((entry) => Array.isArray(entry) && entry.length === 2);
}

function forgetGame() {
    try {
        sessionStorage.removeItem(GAME_KEY);
    } catch {
        // storage unavailable: nothing was saved
    }
}

/** The game cannot start without a host PIN: the game stays picked, to start once there is one. */
function askForHostPin() {
    if ($<HTMLSelectElement>('#games').value) {
        show($('#startSelected')); // the picked game starts from here
    }
    showSelectError(t.host.hostPinMissing);
    const input = $<HTMLInputElement>('#hostPin');
    input.setAttribute('aria-invalid', 'true');
    input.select();
    input.focus();
}

function loadGames() {
    const input = $('#hostPin');
    input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault(); // else the same Enter also opens the game list
            if ($<HTMLSelectElement>('#games').value) {
                sendJoin($<HTMLSelectElement>('#games').value);
            } else {
                $('#games').focus();
            }
        }
    });
    $('#startSelected').addEventListener('click', () => sendJoin($<HTMLSelectElement>('#games').value));
    const select = $<HTMLSelectElement>('#games');
    for (const g of data.games) {
        select.add(new Option(g.name, g.id));
    }
    select.addEventListener('change', (e) => {
        e.preventDefault();
        if (select.value) {
            // the address now hosts this game: to bookmark or pass on
            const url = new URL(location.href);
            url.searchParams.set('game', select.value);
            history.replaceState(null, '', url);
            sendJoin(select.value);
        }
    });

    // A game picked for this page (its preview, or ?game=): ready, but started only on request, so
    // a preview that reloads on every save does not open a game each time
    if (data.selectedGame) {
        select.value = data.selectedGame;
        show($('#startSelected'));
        $('#hostPin').focus();
    }
}

function getQuestion(questionNumber: number) {
    return game!.questions[questionNumber];
}

function isMoreQuestions() {
    return game!.questions.length > currentQuestNum;
}

/** Seconds to answer the question: its own time, or the default. */
function timeToAnswer(question: Question) {
    const time = Math.round(Number(question.time));
    return time > 0 ? Math.min(Math.max(time, MIN_QUESTION_TIME), MAX_QUESTION_TIME) : QUESTION_TIME;
}

/** 1000 points for an answer right away, down to 500 at the last moment. */
function calculateScore(timeUsed: number) {
    const total = questionTime * 1000;
    const timeLeft = total - Math.min(Math.max(timeUsed, 0), total);
    return Math.ceil((timeLeft / total) * 500) + 500;
}

/** Seconds left of the question, from its timer, shown inside the ring (see createProgressBar). */
function createCountdown(element: HTMLElement) {
    const value = $('.countdownValue', element);
    let intervalId: number | null = null;
    let questionTimer: ActionTimer | null = null;
    const update = () => {
        const seconds = Math.ceil(questionTimer!.timeLeft() / 1000);
        value.textContent = String(seconds);
        element.classList.toggle('ending', seconds <= 5);
    };
    return {
        start(timerToShow: ActionTimer) {
            clearInterval(intervalId!);
            questionTimer = timerToShow;
            update();
            show(element);
            intervalId = setInterval(update, 200);
        },
        /** Everyone answered or time is up: stops at zero. */
        stop() {
            clearInterval(intervalId!);
            intervalId = null;
            value.textContent = '0';
            element.classList.remove('ending');
        }
    };
}

/** The bar across the top and the ring of the countdown, both running down the question's time. */
function createProgressBar(container: HTMLElement, ring: Element) {
    const bar = document.createElement('div');
    bar.className = 'progressbar-fill';
    container.append(bar);

    let animations: Animation[] = [];
    return {
        start(duration: number, elapsed: number) {
            animations.forEach((a) => a.cancel());
            animations = [
                bar.animate([
                    {width: '0%', backgroundColor: '#51a8fa'},
                    {width: '100%', backgroundColor: '#b22222'}
                ], {duration, easing: 'ease-in-out', fill: 'forwards'}),
                // the ring runs down evenly, like the seconds inside it
                ring.animate([{strokeDashoffset: 0}, {strokeDashoffset: 100}], {duration, easing: 'linear', fill: 'forwards'})
            ];
            animations.forEach((a) => a.currentTime = elapsed);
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
