import {$, $$, show, hide, showOnly, getJson, fadeVolume, createSocket, format, plural, showInitial, AVATAR_SIZE} from './xphoot-common.js';
import type {Color, PluralPhrases, Question, QuestionAudio} from './xphoot-common.js';
import './xphoot-pwa.js';

/** The page config, from the host controller. */
interface HostConfig {
    wsUrl: string;
    mediaUrl: string;
    songUrl: string;
    qrCodeUrl: string;
    qrCodeSize: number;
    /** Each quiz's music, by id. */
    music: Record<string, string>;
    /** What the remote control's Play sound plays here: sleigh bells with the Christmas theme, else cheers. */
    soundUrl: string;
    /** The screen code in the address, <host page>/<code>, or ''. */
    screen: string;
    lang: string;
    t: HostPhrases;
}

/** The phrases of the sections the page script uses (the template has them all). */
interface HostPhrases {
    host: {
        screenCodeMissing: string;
        screenCodeWrong: string;
        notConnected: string;
        waiting: string;
        getReady: string;
        joined: PluralPhrases;
        rightAnswer: string;
        answers: {one: string; other: string};
        everyoneAnswered: string;
        answeredOf: string;
        gained: string;
        scoreboard: string;
        finalScoreboard: string;
        climbed: PluralPhrases;
        dropped: PluralPhrases;
        podium: Record<string, string>; // by place: 1, 2, 3
    };
    shape: Record<Color, string>;
}

/**
 * The game as the server shows it on the big screens (see screenState in lib/xphoot/play.ts). From the
 * network: typed as the server sends it, but only what is checked can be relied on.
 */
interface ScreenState {
    pin: string;
    /** Counts the game's changes: a state with a lower one came late. */
    revision?: number;
    gameId: string;
    name: string;
    phase: 'lobby' | 'question' | 'answers' | 'points' | 'standings' | 'over';
    /** Tells a new step from news in the same one. */
    step: number;
    /** Milliseconds the step has left, or null if it waits. */
    remaining: number | null;
    duration: number | null;
    paused: boolean;
    muted?: boolean;
    /** The number of the current or last question, from 1. */
    number: number;
    questions: number;
    nextQuestion?: Question;
    /** Without its answer while it is asked. */
    question?: Question;
    questionTime: number;
    /** Everyone has answered. */
    closing: boolean;
    players: string[];
    answered: number;
    counts: Record<Color, number> | null;
    points: Record<string, number>;
    totals: Record<string, number>;
    previous: Record<string, number>;
}

interface HostMessages {
    joinAck: {error?: unknown; errorType?: unknown; pin?: unknown};
    state: {state?: ScreenState};
    sound: object;
    avatar: {nick?: unknown; avatar?: unknown};
}

/** What the music services answer: where to play a question's music, if anywhere. */
interface AudioUrl {
    url?: string;
}

const data: HostConfig = JSON.parse(document.body.dataset.config!);
const {lang, t} = data;

const FADE_OUT_TIME = 2000;
// The standings first show the totals before the question, then move to the new ones
const STANDINGS_CHANGE_DELAY = 2200; // ms: once the rows are in
const BOARD_CHANGE_DELAY = 400; // ms: the board of the question's points changes into the new standings
const STANDINGS_CHANGE_TIME = 1200; // ms
const COLORS: Color[] = ['red', 'blue', 'green', 'yellow'];
const SCREEN_CODE_PATTERN = /^[A-Za-z0-9]{8}$/;
const SVG_NS = 'http://www.w3.org/2000/svg';

const answerEls: Record<Color, HTMLElement> = {
    red: $('#answerRed'),
    blue: $('#answerBlue'),
    green: $('#answerGreen'),
    yellow: $('#answerYellow')
};
const panels = $$('#scoresPanel, #questionPanel, #joinPanel, #selectPanel');
const questionAudio = $<HTMLAudioElement>('#questionAudio');
const gameAudio = $<HTMLAudioElement>('#gameAudio');
const soundAudio = $<HTMLAudioElement>('#soundAudio');
const codeInput = $<HTMLInputElement>('#screenCode');

// The big screen page, without a screen code
const HOST_PATH = data.screen ? location.pathname.replace(/\/[^/]*$/, '') : location.pathname.replace(/\/$/, '');
// the game this screen shows, from <host page>/<code>
let screenCode = SCREEN_CODE_PATTERN.test(data.screen) ? data.screen.toLowerCase() : '';
let joined = false;
let shown: ScreenState | null = null; // the state on screen
let tickTimer: ReturnType<typeof setTimeout> | undefined;

// The installed app opened with a link while this window shows a game: it stays on the game (see xphoot-pwa)
addEventListener('applaunch', (event) => {
    if (screenCode) {
        event.preventDefault();
    }
});
let standingsTimer: ReturnType<typeof setTimeout> | undefined;
let imageRequest = 0; // the latest question image request; older ones are ignored
const imageUrls = new Map<string, Promise<ImageUrl>>(); // image id and height -> promise of its URL and size; fetched ahead of its question
const playerItems = new Map<string, HTMLLIElement>(); // the lobby's list, by nick
let questionAudioPlaying = false;
// counts the questions' music lookups: one that answers after a newer began, or the music stopped, is dropped
let audioLookup = 0;
let gameMusicPlaying = false;

const progressBar = createProgressBar($('#progressbar'), $<SVGElement>('#countdown .ring'));
const countdown = createCountdown($('#countdown'));
const waitingForPlayers = [...$('#joinStart').childNodes].map((node) => node.cloneNode(true)); // with its animated dots

// The big screen only shows the game: the server runs it, and the remote control drives it. When a
// step's time is up, the screen tells the server, which moves the game on.
const socket = createSocket<HostMessages>(data.wsUrl, {
    onOpen() {
        if (screenCode) {
            socket.send({action: 'join', role: 'screen', screen: screenCode});
        }
    },
    onClose() {
        clearTimeout(tickTimer);
    },
    handlers: {
        joinAck: handleJoinAck,
        state: (msg) => msg.state && isNewer(msg.state) && showState(msg.state),
        sound: playSound,
        avatar: handleAvatar
    }
});

$('#screenForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const code = codeInput.value.trim();
    if (!SCREEN_CODE_PATTERN.test(code)) {
        showCodeError(t.host.screenCodeMissing);
        return;
    }
    screenCode = code.toLowerCase();
    if (!socket.send({action: 'join', role: 'screen', screen: screenCode})) {
        showCodeError(t.host.notConnected);
    }
});
codeInput.addEventListener('input', () => codeInput.removeAttribute('aria-invalid'));
if (!screenCode) {
    codeInput.focus();
}

// Browsers play sound only once the page has had a click or a key press: the first one, e.g. the double
// click for full screen or entering the screen code, starts what the browser held back
const startHeldSound = () => {
    $('#soundBlocked').hidden = true; // the click lets the page play from now on
    for (const audio of [questionAudio, gameAudio]) {
        if (audio.src && audio.dataset.wanted === 'true' && audio.paused && !shown?.paused) {
            audio.play().catch(soundRefused);
        }
    }
};
for (const audio of [questionAudio, gameAudio, soundAudio]) {
    audio.addEventListener('playing', () => {
        $('#soundBlocked').hidden = true;
    });
}
document.addEventListener('click', startHeldSound, true);
document.addEventListener('keydown', startHeldSound, true);

// Full screen with a double click, or a click on the logo
const fullScreen = () => {
    if (document.fullscreenEnabled && !document.fullscreenElement) {
        document.body.requestFullscreen().catch(() => {
            // refused: keep going in a window
        });
    }
};
$('#selectPanelLogo img').addEventListener('click', fullScreen);
document.addEventListener('dblclick', fullScreen);

// HANDLERS

// The game and revision of the state on screen
let shownRevision = {pin: '', revision: -1};

/**
 * Whether a state is not older than the one on screen: the server sends each change as it is made, and
 * two changes made at about the same time can arrive the other way round.
 */
function isNewer({pin, revision}: ScreenState) {
    if (typeof revision !== 'number' || pin !== shownRevision.pin) {
        shownRevision = {pin, revision: typeof revision === 'number' ? revision : -1};
        return true;
    }
    if (revision < shownRevision.revision) {
        return false;
    }
    shownRevision.revision = revision;
    return true;
}

function handleJoinAck(msg: HostMessages['joinAck']) {
    shownRevision = {pin: '', revision: -1};
    if (msg.error) {
        // the code leads to no game, or its game is over and gone
        joined = false;
        screenCode = '';
        history.replaceState(null, '', HOST_PATH);
        showOnly(panels, $('#selectPanel'));
        showCodeError(t.host.screenCodeWrong);
        return;
    }
    joined = true;
    // in the address, so a reload or a bookmark shows the game again
    history.replaceState(null, '', `${HOST_PATH}/${screenCode}`);
    hide($('#codeError'));
}

function showCodeError(text: string) {
    const error = $('#codeError');
    error.textContent = text;
    show(error);
    codeInput.setAttribute('aria-invalid', 'true');
    codeInput.select();
    codeInput.focus();
}

/** Shows the game as the server sends it: a new step, or news in the one on screen. */
function showState(state: ScreenState) {
    if (!joined || !state || typeof state !== 'object') {
        return;
    }
    const before = shown;
    shown = state;
    socket.keepAlive(state.phase !== 'over'); // the big screen moves the game on: its connection must not die unnoticed
    if (state.step !== before?.step) {
        showStep(state, before);
    } else {
        showNews(state, before);
    }
    setPaused(state);
    setMuted(state.muted === true);
    preloadQuestion(state.nextQuestion);

    // when the step's time is up, the server moves the game on
    clearTimeout(tickTimer);
    if (typeof state.remaining === 'number' && !state.paused) {
        const step = state.step;
        tickTimer = setTimeout(() => socket.send({action: 'tick', pin: state.pin, step}), state.remaining);
    }
}

/** A new step of the game; the screen may have come in at any point, e.g. after a reload. */
function showStep(state: ScreenState, before: ScreenState | null) {
    if (state.phase !== 'lobby' && state.phase !== 'over') {
        playGameMusic(state.gameId);
    }
    switch (state.phase) {
    case 'lobby':
        displayJoinPanel(state);
        updatePlayers(state.players);
        break;
    case 'question':
        displayQuestion(state);
        break;
    case 'answers':
        displayAnswers(state, before);
        break;
    case 'points':
        displayScores(state, 'points');
        break;
    case 'standings':
        displayScores(state, 'standings');
        break;
    case 'over':
        displayScores(state, 'over');
        stopGameMusic();
        break;
    default:
    }
}

/** News in the step on screen: players joining, answers coming in, or everyone has answered. */
function showNews(state: ScreenState, before: ScreenState | null) {
    if (state.phase === 'lobby') {
        updatePlayers(state.players);
    } else if (state.phase === 'question') {
        showAnswerCount(state.answered);
        if (state.closing && !before?.closing) {
            // everyone has answered: a short grace period, so the last one can still change it; the bar and
            // the seconds run down to its end, as on the phones
            showClock(state);
        } else if (state.paused !== before?.paused) {
            countdown.start(state.remaining ?? 0, state.paused);
        }
    }
}

/** A paused game: the clocks and the music stop. */
function setPaused(state: ScreenState) {
    const paused = state.paused === true;
    $('#pausedBanner').hidden = !paused;
    if (paused) {
        progressBar.pause();
        for (const audio of [questionAudio, gameAudio]) {
            audio.pause();
        }
    } else {
        progressBar.resume();
        for (const audio of [questionAudio, gameAudio]) {
            if (audio.dataset.wanted === 'true' && audio.paused && audio.src) {
                play(audio);
            }
        }
    }
}

// DISPLAY

function displayJoinPanel(state: ScreenState) {
    showOnly(panels, $('#joinPanel'));
    $('#pin').textContent = state.pin;
    document.title = `${state.name} – xpHoot`;
    displayJoinQrCode(state.pin);
    fitPlayers();
}

function displayJoinQrCode(pin: string) {
    const figure = $('#joinQr');
    const img = $<HTMLImageElement>('img', figure);
    const url = new URL(data.qrCodeUrl, location.href);
    url.searchParams.set('pin', pin);
    url.searchParams.set('size', String(data.qrCodeSize));
    if (img.src && new URL(img.src).searchParams.get('pin') === pin) {
        return; // this game's code, maybe from the page itself
    }
    // the code's room is kept while it loads, so the address and the PIN do not move when it comes
    figure.classList.add('loading');
    show(figure);
    img.onload = () => figure.classList.remove('loading');
    img.onerror = () => {
        hide(figure);
        fitPlayers(); // the room is free for the players
    };
    img.src = url.href;
}

// PLAYERS' PHOTOS

/** Players' photos, by nick, as JPEG data URLs: the server sends each once (see avatars.ts). */
const avatars = new Map<string, string>();

/** A player's photo; null when the player has left the game, so whoever takes the nick next does not get it. */
function handleAvatar({nick, avatar}: HostMessages['avatar']) {
    if (typeof nick !== 'string') {
        return;
    }
    if (avatar === null) {
        avatars.delete(nick);
    } else if (typeof avatar === 'string' && avatar.startsWith('data:image/jpeg;base64,')) {
        avatars.set(nick, avatar);
    } else {
        return;
    }
    // a photo may come after the player is on screen
    for (const element of $$('.avatar')) {
        if (element.dataset.nick === nick) {
            element.replaceWith(avatarOf(nick));
        }
    }
}

/**
 * A player's photo, or the first letter of the nick in a circle of an answer colour. Decorative: the nick
 * is always next to it.
 */
function avatarOf(nick: string): HTMLElement {
    const photo = avatars.get(nick);
    if (photo) {
        const img = document.createElement('img');
        img.className = 'avatar';
        img.alt = '';
        img.width = img.height = AVATAR_SIZE;
        img.src = photo;
        img.dataset.nick = nick;
        return img;
    }
    const initial = document.createElement('div');
    initial.className = 'avatar';
    initial.setAttribute('aria-hidden', 'true');
    showInitial(initial, nick.trim() ? nick : '?'); // drawn by the style: the row's text stays the nick
    initial.dataset.nick = nick;
    return initial;
}

// Sizes of the lobby's names, biggest first (see #players in the style), and the most players each starts with
// (the last one only while the list does not fit)
const PLAYER_SIZES = [4, 8, 16, 32, 64, Infinity, Infinity];

/**
 * Sizes the lobby's names: the fewer the players, the bigger, and smaller still while the list runs off
 * the screen. Also when the window changes size.
 */
function fitPlayers() {
    const list = $('#players');
    const count = list.children.length;
    let size = PLAYER_SIZES.findIndex((most) => count <= most) + 1;
    const setSize = () => {
        list.classList.remove(...PLAYER_SIZES.map((_, i) => `size-${i + 1}`));
        list.classList.add(`size-${size}`);
    };
    setSize();
    if (list.offsetParent === null) {
        return; // not on screen: nothing to measure
    }
    while (size < PLAYER_SIZES.length && list.getBoundingClientRect().bottom > innerHeight) {
        size++;
        setSize();
    }
}
addEventListener('resize', () => fitPlayers());

/** The lobby's list of players, as it is now: new ones fly in, removed ones go. */
function updatePlayers(players: string[]) {
    const nicks = Array.isArray(players) ? players.filter((nick) => typeof nick === 'string') : [];
    for (const [nick, li] of playerItems) {
        if (!nicks.includes(nick)) {
            li.remove();
            playerItems.delete(nick);
        }
    }
    for (const nick of nicks) {
        if (!playerItems.has(nick)) {
            const li = document.createElement('li');
            const name = document.createElement('span');
            name.textContent = nick;
            li.append(avatarOf(nick), name);
            li.classList.add('fadeIn');
            playerItems.set(nick, li);
            $('#players').append(li);
        }
    }
    const count = nicks.length;
    fitPlayers();
    $('#joinPlayersTitle').textContent = plural(lang, t.host.joined, count);
    $('#joinPlayersHeader').hidden = count === 0;
    const status = $('#joinStart');
    status.classList.toggle('start-ready', count > 0);
    if (count > 0) {
        status.textContent = t.host.getReady;
    } else {
        status.replaceChildren(...waitingForPlayers.map((node) => node.cloneNode(true)));
    }
}

/** A question, with its clock; part of its time may be gone already. */
function displayQuestion(state: ScreenState) {
    const question = state.question ?? {question: ''};
    if (question.audio) {
        if (gameMusicPlaying) {
            fadeVolume(gameAudio, 0, 1000);
        }
        playQuestionAudio(question.audio);
    }
    showOnly(panels, $('#questionPanel'));
    $('#questionText').textContent = question.question;
    withImage(question);

    const image = $<HTMLImageElement>('#questionImage');
    hide(image);
    const request = ++imageRequest;
    if (question.image) {
        loadImage(question.image).then(({url, width, height}) => {
            if (request === imageRequest && shown?.phase === 'question') {
                // the image's shape before it has loaded; the layout sets the size it is shown at
                if (width && height) {
                    image.width = width;
                    image.height = height;
                } else {
                    image.removeAttribute('width');
                    image.removeAttribute('height');
                }
                image.src = url;
                show(image);
            }
        }).catch(console.error);
    }

    displayAnswerGrid(question);
    showAnswerCount(state.answered);
    showClock(state);
}

/** The bar and the seconds left of the question: to the question's deadline, the shorter one once everyone has answered. */
function showClock(state: ScreenState) {
    const duration = state.duration || state.questionTime || 0;
    const remaining = state.remaining ?? 0;
    progressBar.start(duration, duration - remaining);
    if (state.paused) {
        progressBar.pause();
    }
    countdown.start(remaining, state.paused);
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
}

function showAnswerCount(count: number) {
    const value = Number.isInteger(count) ? count : 0;
    showDigits($('.answerCountValue'), value);
    $('.answerCountLabel').textContent = new Intl.PluralRules(lang).select(value) === 'one' ? t.host.answers.one : t.host.answers.other;
}

/** The question is over: its right answer, and how many picked each. */
function displayAnswers(state: ScreenState, before: ScreenState | null) {
    const question = state.question ?? {question: ''};
    if (before?.phase !== 'question' || before.number !== state.number) {
        displayQuestionPanelFor(question); // came in now: the question is not on screen
    }
    progressBar.reset();
    countdown.stop();
    hide($('#countdown'));
    audioLookup++;
    if (questionAudioPlaying) {
        questionAudioPlaying = false;
        questionAudio.dataset.wanted = 'false';
        fadeVolume(questionAudio, 0, 2000);
        if (gameMusicPlaying) {
            fadeVolume(gameAudio, 1, 2000);
        }
    }
    for (const color of COLORS) {
        answerEls[color].classList.toggle('dimmed', color !== question.answer);
    }
    showAnswerChart(question, state);
}

/** The question panel without its clock, for a screen that comes in after the question. */
function displayQuestionPanelFor(question: Question) {
    showOnly(panels, $('#questionPanel'));
    $('#questionText').textContent = question.question;
    withImage(question);
    hide($('#questionImage'));
    displayAnswerGrid(question);
}

/** A bar per answer with how many picked it; the right one is ticked. */
function showAnswerChart(question: Question, state: ScreenState) {
    const counts: Record<Color, number> = {red: 0, blue: 0, green: 0, yellow: 0};
    for (const color of COLORS) {
        const count = Number(state.counts?.[color]);
        counts[color] = Number.isInteger(count) && count > 0 ? count : 0;
    }
    const most = Math.max(1, ...Object.values(counts));

    hide($('.answerCount'));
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
    const answered = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const everyone = Math.max(state.players.length, answered);
    $('figcaption', chart).textContent = answered === everyone
        ? t.host.everyoneAnswered
        : format(t.host.answeredOf, answered, everyone);
    // restart the bars' animation
    chart.classList.remove('grown');
    void chart.offsetWidth;
    chart.classList.add('grown');
    show(chart);
}

/** A player on the scoreboard: the score shown, and the total before the last question. */
interface ScoreRow {
    nick: string;
    score: number;
    before: number;
    /** Points for the question. */
    /** The points for the question, on the board of the question's points only. */
    gained: number | null;
}

/**
 * The scoreboard after a question, one board for both steps: first (points) the standings before the
 * question, with the points each player got for it; then (standings, or over after the last question) the
 * same board moves to the new standings (see changeStandings). A board of another question fades out first.
 */
let board: {number: number; items: Map<string, HTMLLIElement>; order: ScoreRow[]; sorted: ScoreRow[]; moved: boolean} | null = null;

function displayScores(state: ScreenState, kind: 'points' | 'standings' | 'over') {
    const onScreen = !$('#scoresPanel').hidden && $$('#scoresPlayers > ul > li').length > 0;
    if (kind !== 'points' && onScreen && board?.number === state.number) {
        settleStandings(state, kind, board);
        return;
    }
    void (onScreen ? fadeOutScores() : Promise.resolve()).then(() => {
        if (shown?.step === state.step) {
            displayScoreBoard(state, kind);
        }
    });
}

/** The board of the question's points is on screen: it moves to the new standings in place. */
function settleStandings(state: ScreenState, kind: 'standings' | 'over', shownBoard: NonNullable<typeof board>) {
    const final = kind === 'over';
    $('.scoresHeaderText').textContent = final ? t.host.finalScoreboard : t.host.scoreboard;
    if (shownBoard.moved) {
        // with less motion the board showed the new standings at once
        dropGained(shownBoard.items);
        if (final && !$$('#scoresPlayers li.podium').length) {
            markPodium(shownBoard.items, shownBoard.sorted);
        }
        return;
    }
    shownBoard.moved = true;
    const list = $('#scoresPlayers > ul');
    clearTimeout(standingsTimer);
    standingsTimer = setTimeout(() => {
        changeStandings(list, shownBoard.items, shownBoard.order, shownBoard.sorted, final);
        dropGained(shownBoard.items); // the points go into the totals as they count up
        if (final) {
            // the medals once everyone has reached their place
            standingsTimer = setTimeout(() => markPodium(shownBoard.items, shownBoard.sorted), STANDINGS_CHANGE_TIME);
        }
    }, BOARD_CHANGE_DELAY);
}

function displayScoreBoard(state: ScreenState, kind: 'points' | 'standings' | 'over') {
    // after the last question the board is the final one from the start
    const final = kind === 'over' || (kind === 'points' && state.number >= state.questions);
    $('.scoresHeaderText').textContent = final ? t.host.finalScoreboard : t.host.scoreboard;
    showOnly(panels, $('#scoresPanel'));

    clearTimeout(standingsTimer);
    const list = $('#scoresPlayers > ul');
    list.replaceChildren();

    const value = (scores: Record<string, number>, nick: string) => {
        const score = Object.hasOwn(scores ?? {}, nick) ? Number(scores[nick]) : 0;
        return Number.isFinite(score) ? score : 0;
    };
    const rows: ScoreRow[] = state.players.map((nick) => ({
        nick,
        score: value(state.totals, nick),
        before: value(state.previous, nick),
        gained: kind === 'points' && state.points && typeof state.points === 'object' ? value(state.points, nick) : null
    }));
    // equal scores keep the order the players joined in
    const sorted = [...rows].sort((a, b) => b.score - a.score);
    const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    // the question's points wait on the standings before it; the standings step moves them (see settleStandings)
    const waiting = kind === 'points' && motion;
    // shown again, e.g. after a reload: the standings before the question come in, then move
    const changing = !waiting && kind !== 'points' && motion && rows.some((row) => row.before > 0);
    const order = waiting || changing ? [...rows].sort((a, b) => b.before - a.before) : sorted;

    const items = new Map<string, HTMLLIElement>();
    order.forEach((row, i) => {
        const name = document.createElement('span');
        name.textContent = row.nick;
        name.className = 'scoreName';
        const score = document.createElement('span');
        score.textContent = String(waiting || changing ? row.before : row.score);
        score.className = 'scoreValue';

        const li = document.createElement('li');
        li.append(avatarOf(row.nick), name, ...gainedBadge(row.gained), score);
        li.classList.toggle('scoreWinner', !waiting && !changing && i === 0 && !final);
        items.set(row.nick, li);

        setTimeout(() => {
            if (board?.items.get(row.nick) !== li || li.isConnected) {
                return; // another board is on screen by now, or this one moved on already: e.g. after a quick Next
            }
            list.append(li);
            li.classList.add('fadeIn');
        }, easeInOutCubic(i / order.length) * 1000);
    });
    board = {number: state.number, items, order, sorted, moved: !waiting};
    if (changing) {
        standingsTimer = setTimeout(() => {
            changeStandings(list, items, order, sorted, kind === 'over');
            if (kind === 'over') {
                // the medals once everyone has reached their place
                standingsTimer = setTimeout(() => markPodium(items, sorted), STANDINGS_CHANGE_TIME);
            }
        }, STANDINGS_CHANGE_DELAY);
    } else if (kind === 'over') {
        markPodium(items, sorted);
    }
}

/** The points a player got for the question, e.g. +925; nothing for none. */
/** The question's points fade away as they go into the totals: the standings are about the totals. */
function dropGained(items: Map<string, HTMLLIElement>) {
    for (const li of items.values()) {
        const badge = li.querySelector<HTMLElement>('.gained');
        if (!badge) {
            continue;
        }
        const text = badge.nextElementSibling?.classList.contains('visually-hidden') ? badge.nextElementSibling : null;
        const done = () => {
            badge.replaceWith();
            text?.replaceWith();
        };
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
            done();
        } else {
            badge.animate([{opacity: 1}, {opacity: 0}], {duration: 400, easing: 'ease-out'}).finished.then(done, done);
        }
    }
}

/** The points for the question next to the total: 0 too, so every player sees how the question went. */
function gainedBadge(points: number | null) {
    if (points === null) {
        return [];
    }
    const badge = document.createElement('span');
    badge.className = points > 0 ? 'gained' : 'gained none';
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = `+${points}`;
    const text = document.createElement('span');
    text.className = 'visually-hidden';
    text.textContent = format(t.host.gained, points);
    return [badge, text];
}

/** The final standings: the winner in gold, second in silver and third in bronze, each with its medal. Equal totals share a place. */
function markPodium(items: Map<string, HTMLLIElement>, sorted: ScoreRow[]) {
    const medals = ['🥇', '🥈', '🥉'];
    for (const row of sorted) {
        const place = sorted.filter((other) => other.score > row.score).length + 1;
        if (place > 3 || row.score <= 0) {
            continue;
        }
        const li = items.get(row.nick)!;
        li.classList.add('podium', `place${place}`);
        const medal = document.createElement('span');
        medal.className = 'medal';
        medal.setAttribute('aria-hidden', 'true');
        medal.textContent = medals[place - 1];
        const text = document.createElement('span');
        text.className = 'visually-hidden';
        text.textContent = t.host.podium[place];
        li.prepend(medal, text);
    }
}

/**
 * Moves the rows from the standings before the question (shown) to the new ones (sorted): each row
 * slides to its new place while its total counts up, with a green ▲ for players who went up and a red ▼ for those who went down.
 */
function changeStandings(list: HTMLElement, items: Map<string, HTMLLIElement>, order: ScoreRow[], sorted: ScoreRow[], final = false) {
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
        li.classList.toggle('scoreWinner', i === 0 && !final);

        // up the board in green, down in red; after the first question there was no board to move on
        const climbed = order.indexOf(row) - i;
        if (climbed !== 0 && order.some((other) => other.before > 0)) {
            const up = climbed > 0;
            const places = Math.abs(climbed);
            const badge = document.createElement('span');
            badge.className = `rankChange ${up ? 'up' : 'down'}`;
            badge.setAttribute('aria-hidden', 'true');
            badge.textContent = `${up ? '▲' : '▼'} ${places}`;
            const text = document.createElement('span');
            text.className = 'visually-hidden';
            text.textContent = plural(lang, up ? t.host.climbed : t.host.dropped, places);
            li.querySelector('.scoreName')!.after(badge, text);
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
    board = null;
    const items = $$('#scoresPlayers > ul > li');
    for (const li of items) {
        li.classList.remove('fadeIn', 'scoreWinner', 'podium', 'place1', 'place2', 'place3');
        li.classList.add('fadeOut');
    }
    return new Promise((resolve) => setTimeout(resolve, items.length ? FADE_OUT_TIME : 0))
        .then(() => $('#scoresPlayers > ul').replaceChildren());
}

/** Where a question image is, and its size in pixels when known. */
interface ImageUrl {
    url: string;
    width?: number;
    height?: number;
}

/** Fetches a question image's URL and the image itself, once per shown size. */
function loadImage(imageId: string) {
    const height = imageHeight();
    const key = `${imageId}@${height}`;
    if (!imageUrls.has(key)) {
        const request = getJson<ImageUrl>(data.mediaUrl, {imageId, height}).then((image) => {
            new Image().src = image.url; // into the browser cache
            return image;
        });
        request.catch(() => imageUrls.delete(key)); // try again next time
        imageUrls.set(key, request);
    }
    return imageUrls.get(key)!;
}

/** A question with an image gives it more of the screen, the answers less: until the next question, chart included. */
function withImage(question: Question) {
    $('#questionPanel').classList.toggle('with-image', typeof question.image === 'string' && question.image !== '');
}

/**
 * The most an image can be shown at, in device pixels: the screen less the answers (a third with an image,
 * see @image-answers) and some room for the question. The same while the image is hidden, so a preloaded
 * image is the one shown; the image comes no bigger than it is, and the layout fits it in the room there is.
 */
function imageHeight() {
    return Math.round(innerHeight * 0.6 * devicePixelRatio) || '';
}

/** Fetches the next question's image while this one is on. */
function preloadQuestion(question: Question | undefined) {
    if (typeof question?.image === 'string') {
        loadImage(question.image).catch(() => undefined);
    }
}

// AUDIO

/** The host mutes all big screens from the remote control. */
function setMuted(muted: boolean) {
    for (const audio of [questionAudio, gameAudio, soundAudio]) {
        audio.muted = muted;
    }
}

/**
 * The remote control's Play sound, over the game music: sleigh bells or cheers, by the site's theme. Again
 * from the start if it is still on. A question's music comes first: no sound while it plays.
 */
function playSound() {
    if (!joined || !data.soundUrl || questionAudioPlaying) {
        return;
    }
    if (soundAudio.getAttribute('src') !== data.soundUrl) {
        soundAudio.src = data.soundUrl;
    }
    soundAudio.currentTime = 0;
    soundAudio.play().catch(soundRefused);
}

/** Stops a sound from the remote control at once. */
function stopSound() {
    soundAudio.pause();
    if (soundAudio.src) {
        soundAudio.currentTime = 0;
    }
}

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
    stopSound(); // the question's music comes first
    const lookup = ++audioLookup;
    const current = () => lookup === audioLookup && questionAudioPlaying;
    const tryNext = (): Promise<string | null | undefined> | null => {
        const next = current() ? sources.shift() : undefined;
        return next ? next().catch((): AudioUrl => ({})).then((result) => result.url || tryNext()) : null;
    };
    tryNext()!.then((url) => {
        if (url && current()) {
            questionAudio.src = url;
            startAudio(questionAudio, 1500);
        }
    }).catch(console.error);
}

function playGameMusic(gameId: string) {
    const musicUrl = Object.hasOwn(data.music, gameId) ? data.music[gameId] : '';
    if (!musicUrl || gameMusicPlaying) {
        return;
    }
    gameAudio.src = musicUrl;
    gameMusicPlaying = true;
    startAudio(gameAudio, 1500);
}

function stopGameMusic() {
    if (gameMusicPlaying) {
        gameMusicPlaying = false;
        gameAudio.dataset.wanted = 'false';
        fadeVolume(gameAudio, 0, 5000).then(() => gameAudio.pause());
    }
}

function startAudio(audio: HTMLMediaElement, fadeTime: number) {
    audio.volume = 0;
    audio.dataset.wanted = 'true';
    if (!shown?.paused) {
        play(audio);
    }
    fadeVolume(audio, 1, fadeTime);
}

/** Plays; if the browser wants a click first, the first click or key press on the page starts it. */
function play(audio: HTMLMediaElement) {
    audio.play().catch(soundRefused);
}

/** Asks for the click the browser wants before it plays sound. */
function soundRefused(error: unknown) {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
        $('#soundBlocked').hidden = false;
    }
}

// UTILS

function getLayoutClass(question: Question) {
    let layout = 2;
    if (question.green) {
        layout = question.yellow ? 4 : 3;
    }
    return `answer-grid-${layout}`;
}

function easeInOutCubic(x: number) {
    return x < .5 ? 4 * x * x * x : (x - 1) * (2 * x - 2) * (2 * x - 2) + 1;
}

// Seven-segment digits, like a clock's display: the unlit segments show faintly, so an 8 lights them all.
// Each digit is 56 × 100, its segments 14 thick, at their ends a 2 gap.
const SEGMENT_WIDTH = 56, SEGMENT_HEIGHT = 100, SEGMENT_GAP = 14;
const SEGMENTS = ((w: number, h: number, t: number, g: number) => {
    const half = t / 2;
    const across = (y: number) => {
        const x1 = half + g, x2 = w - half - g;
        return `M${x1} ${y}L${x1 + half} ${y - half}H${x2 - half}L${x2} ${y}L${x2 - half} ${y + half}H${x1 + half}Z`;
    };
    const down = (x: number, y1: number, y2: number) =>
        `M${x} ${y1}L${x + half} ${y1 + half}V${y2 - half}L${x} ${y2}L${x - half} ${y2 - half}V${y1 + half}Z`;
    const top = half + g, middle = h / 2, bottom = h - half - g;
    return {
        a: across(half), b: down(w - half, top, middle - g), c: down(w - half, middle + g, bottom),
        d: across(h - half), e: down(half, middle + g, bottom), f: down(half, top, middle - g), g: across(middle)
    };
})(SEGMENT_WIDTH, SEGMENT_HEIGHT, 14, 2);
const LIT = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];

/**
 * Shows a number in seven-segment digits, two at least: a leading blank digit shows its unlit segments,
 * as on a real display. The number itself stays in the element as text, for screen readers.
 */
function showDigits(element: HTMLElement, value: number) {
    const text = String(value);
    if (element.dataset.value === text) {
        return;
    }
    element.dataset.value = text;
    const digits = text.padStart(2, ' ');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${digits.length * (SEGMENT_WIDTH + SEGMENT_GAP) - SEGMENT_GAP} ${SEGMENT_HEIGHT}`);
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.classList.add('segments');
    [...digits].forEach((digit, i) => {
        const lit = LIT[Number(digit)] ?? '';
        const group = document.createElementNS(SVG_NS, 'g');
        group.setAttribute('transform', `translate(${i * (SEGMENT_WIDTH + SEGMENT_GAP)} 0)`);
        for (const [name, path] of Object.entries(SEGMENTS)) {
            const segment = document.createElementNS(SVG_NS, 'path');
            segment.setAttribute('d', path);
            segment.classList.add(lit.includes(name) && digit !== ' ' ? 'lit' : 'unlit');
            group.append(segment);
        }
        svg.append(group);
    });
    const number = document.createElement('span');
    number.className = 'visually-hidden';
    number.textContent = text;
    element.replaceChildren(number, svg);
}

/** Seconds left of the question, shown inside the ring (see createProgressBar). */
function createCountdown(element: HTMLElement) {
    const value = $('.countdownValue', element);
    let intervalId: ReturnType<typeof setInterval> | undefined;
    let deadline = 0;
    const show = (milliseconds: number) => {
        const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
        showDigits(value, seconds);
        element.classList.toggle('ending', seconds <= 5);
    };
    return {
        /** Counts down from the time left; a paused one stays. */
        start(remaining: number, paused: boolean) {
            clearInterval(intervalId);
            show(remaining);
            element.hidden = false;
            if (!paused) {
                deadline = performance.now() + remaining;
                intervalId = setInterval(() => show(deadline - performance.now()), 200);
            }
        },
        /** Everyone answered or time is up: stops at zero. */
        stop() {
            clearInterval(intervalId);
            showDigits(value, 0);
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
            animations.forEach((a) => a.currentTime = Math.max(0, elapsed));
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
