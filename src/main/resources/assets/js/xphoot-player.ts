import {$, $$, show, hide, showOnly, createSocket, format, plural, ordinal, showInitial, AVATAR_SIZE} from './xphoot-common.js';
import type {Color, PluralPhrases, Question} from './xphoot-common.js';
import './xphoot-pwa.js';

/** The page config, from the player controller. */
interface PlayerConfig {
    wsUrl: string;
    lang: string;
    t: PlayerPhrases;
}

/** The phrases of the sections the page script uses (the template has them all). */
interface PlayerPhrases {
    player: {
        join: string;
        joining: string;
        pinInvalid: string;
        nickMissing: string;
        addPhoto: string;
        changePhoto: string;
        photoError: string;
        photoReading: string;
        notConnected: string;
        nickTaken: string;
        pinWrong: string;
        removed: string;
        connectionLost: string;
        reconnected: string;
        ready: string;
        readyText: string;
        backText: string;
        pickAnswer: string;
        answerSent: string;
        youAnswered: string;
        pickNew: string;
        yourAnswer: string;
        paused: string;
        rightAnswer: string;
        timeUp: string;
        points: string;
        noPoints: string;
        lead: string;
        tookLead: string;
        standings: string;
        up: PluralPhrases;
        down: PluralPhrases;
        behind: string;
        ahead: string;
        streak: string;
        rightOf: string;
        bestStreak: string;
        wonBy: string;
        fromPlace: string;
        won: string;
        placeOf: string;
        colours: string;
        coloursAuto: string;
        coloursLight: string;
        coloursDark: string;
        score: PluralPhrases;
        ordinal: PluralPhrases;
    };
    shape: Record<Color, string>;
}

/** How the player did on a question, as the host scored it. */
interface Result {
    points: number;
    total: number;
    place: number;
    /** The answer the server has from the player, or null; missing from older servers. */
    answer?: unknown;
    /** The place before the question; null after the first. */
    previousPlace?: number | null;
    /** Right answers so far, in a row now, and most in a row. */
    right?: number;
    streak?: number;
    bestStreak?: number;
    /** The nearest players with more and with fewer points. */
    ahead?: Neighbour | null;
    behind?: Neighbour | null;
}
interface Neighbour {
    nick: string;
    gap: number;
}

// Messages from the game server, most of them passed on from the host. They are untrusted: typed as
// the game sends them, but only what the handlers check can be relied on.
interface JoinAck {
    error?: unknown;
    errorType?: string;
    pin: string;
    nick: string;
    sessionId: string;
}
interface QuestBegin {
    question: Question;
    number?: number | null;
    /** Milliseconds to answer. */
    time?: number;
    elapsed?: number;
    /** After a reconnect: the answer the server has from this player. */
    answer?: unknown;
}
interface QuestEnd {
    correctAnswer?: Color | null;
    /** After a reconnect: the answer the server has from this player. */
    answer?: unknown;
    number?: number | null;
    results?: Record<string, Result>;
}
interface StandingNews {
    number?: number | null;
    results?: Record<string, Result>;
}
interface PauseOrResume {
    number?: number | null;
}
interface AnswerAck {
    number?: unknown;
    answer?: unknown;
}
interface Deadline {
    number?: number | null;
    /** The question's milliseconds to answer now, from its start. */
    time?: number;
}
interface PlayerMessages {
    joinAck: JoinAck;
    answerAck: AnswerAck;
    questBegin: QuestBegin;
    questEnd: QuestEnd;
    standing: StandingNews;
    pause: PauseOrResume;
    deadline: Deadline;
    resume: PauseOrResume;
    removed: unknown;
    quizEnd: {scores?: Record<string, number>; results?: Record<string, Result>; questions?: number};
}

/** What the player keeps in the session storage, to rejoin after the page reloads. */
interface SavedSession {
    pin?: string;
    nick?: string;
    sessionId?: string;
    avatar?: string;
}

const data: PlayerConfig = JSON.parse(document.body.dataset.config!);
const role = 'player';
const {lang, t} = data;

const COLORS: Color[] = ['red', 'blue', 'green', 'yellow'];
const isColor = (value: unknown): value is Color => COLORS.includes(value as Color);
const STORAGE_KEY = 'xphoot-player';
// The nickname and photo of the last game, kept until the player forgets them or the browser clears them
const PROFILE_KEY = 'xphoot-profile';
// The photo: a square JPEG this many pixels wide, at most this long as a data URL (the server's limit is 32 kB)
const MAX_AVATAR_LENGTH = 30000;

const answerEls = Object.fromEntries(
    COLORS.map((color) => [color, $(`.answer[data-color="${color}"]`)])
) as Record<Color, HTMLElement>;
const panels = $$('main > .panel');
const pinInput = $<HTMLInputElement>('#pin');
const nickInput = $<HTMLInputElement>('#nick');
const joinButton = $<HTMLButtonElement>('#sendJoin');
const message = $('#message');
const answerGrid = $('#answer-grid');
const answerStatus = $('#answerStatus');
const changeButton = $('#changeAnswer');
const connection = $('#connection');

let gamePin: string | undefined, playerNick: string | undefined, sessionId: string | undefined;
let currentQuestion: Question | undefined, currentAnswer: Color | null | undefined, answerTime: number, startTime: number;
// Numbers of the question on screen and of the last result shown (the host numbers them from 1)
let questionNumber: number | null = null, resultNumber: number | null = null, standingNumber: number | null = null;
let acceptingAnswers = false;
let paused = false, pausedAt = 0; // the host paused the open question
let timeBar: Animation | null = null; // the time left to answer
let answerPending = false; // the answer picked has not been confirmed by the server yet
let currentPanel: HTMLElement | null = null;
let wasDisconnected = false;
let avatar: string | null = null; // the photo the player picked, as a JPEG data URL
let readingPhoto = false;

// A pin in the URL (e.g. from the QR code on the host screen) leaves only the nick to enter
const urlPin = new URLSearchParams(location.search).get('pin')?.trim();
if (urlPin) {
    pinInput.value = urlPin;
    hide($('#pinField'));
}

// Mobile browsers often reload tabs that were in the background; rejoin as the same player
restoreSession();

// The installed app opened with a link while this window is open, e.g. by scanning the QR code again: a
// player in the game the link is for stays in it; else the window goes to the link (see xphoot-pwa)
addEventListener('applaunch', (event) => {
    const url = (event as CustomEvent<URL>).detail;
    if (playerNick && url.pathname === location.pathname && url.searchParams.get('pin') === String(gamePin)) {
        event.preventDefault();
    }
});

const socket = createSocket<PlayerMessages>(data.wsUrl, {
    onOpen() {
        if (wasDisconnected) {
            setConnectionStatus(t.player.reconnected);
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
            setConnectionStatus(t.player.connectionLost);
        }
    },
    handlers: {
        joinAck: handleJoined,
        answerAck: handleAnswerAck,
        questBegin: handleQuestionBegin,
        questEnd: handleQuestionEnded,
        standing: handleStanding,
        pause: handlePause,
        deadline: handleDeadline,
        resume: handleResume,
        removed: handleRemoved,
        quizEnd: (msg) => handleQuizEnd(msg.scores, ownResult(msg.results), msg.questions)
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

const avatarInput = $<HTMLInputElement>('#avatarInput');
// the circle adds or changes the photo; Add a picture beside it does the same while there is none
const avatarFace = $<HTMLButtonElement>('#avatarFace');
const avatarPick = $<HTMLButtonElement>('#avatarPick');
const avatarRemove = $<HTMLButtonElement>('#avatarRemove');
avatarFace.addEventListener('click', () => avatarInput.click());
avatarPick.addEventListener('click', () => avatarInput.click());
avatarInput.addEventListener('change', () => {
    const file = avatarInput.files?.[0];
    avatarInput.value = ''; // picking the same file again still counts
    if (file) {
        void pickPhoto(file);
    }
});
// without a photo, the circle shows the nick's first letter as it is typed, as the big screen will
nickInput.addEventListener('input', () => showFace());
const remembered = $('#remembered');
$('#forgetMe').addEventListener('click', () => {
    forgetProfile();
    nickInput.value = '';
    setAvatar(null);
    nickInput.focus();
});

avatarRemove.addEventListener('click', () => {
    setAvatar(null);
    avatarPick.focus(); // Remove gives way to Add a picture
});

// Colours: Auto follows the phone's light or dark mode. Light or Dark is kept in a cookie, so the page
// comes in those colours from the server, without a flash of the others.
const COLOURS_COOKIE = 'xphoot-colours';
const coloursButton = $<HTMLButtonElement>('#colours');
const NEXT_COLOURS: Record<Colours, Colours> = {auto: 'light', light: 'dark', dark: 'auto'};
const themeColours = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
themeColours.forEach((meta) => (meta.dataset.auto = meta.content));
const pickedColours = (): Colours => {
    const picked = document.documentElement.dataset.colours
        ?? /(?:^|;\s*)xphoot-colours=(light|dark)/.exec(document.cookie)?.[1];
    return picked === 'light' || picked === 'dark' ? picked : 'auto';
};
showColours(pickedColours());
coloursButton.addEventListener('click', () => {
    const colours = NEXT_COLOURS[pickedColours()];
    document.cookie = colours === 'auto'
        ? `${COLOURS_COOKIE}=; path=/; max-age=0; samesite=lax`
        : `${COLOURS_COOKIE}=${colours}; path=/; max-age=${400 * 24 * 3600}; samesite=lax`; // as long as browsers keep one
    showColours(colours);
});

if (!playerNick) {
    loadProfile(); // a new game: the nickname and photo of the last one
}
void takeSharedPhoto();

keepScreenAwake();

// JOIN

function join() {
    const pin = pinInput.value.trim();
    const nick = nickInput.value.trim();

    if (!/^\d{5}$/.test(pin)) {
        return showJoinError(pinInput, t.player.pinInvalid);
    }
    if (!nick) {
        return showJoinError(nickInput, t.player.nickMissing);
    }
    if (readingPhoto) {
        return; // joins once the photo is ready
    }
    if (!sendJoin(nick, pin, undefined, avatar)) {
        message.textContent = t.player.notConnected;
        return;
    }
    joinButton.disabled = true;
    joinButton.textContent = t.player.joining;
}

function showJoinError(input: HTMLInputElement, text: string) {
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
    joinButton.textContent = t.player.join;
}

function showJoinPanel() {
    showPanel($('#joinPanel'));
    resetJoinButton();
    (urlPin && !pinInput.hasAttribute('aria-invalid') ? nickInput : pinInput).focus();
}

// HANDLERS

function handleJoined(msg: JoinAck) {
    if (msg.error) {
        socket.keepAlive(false);
        if (sessionId) {
            // our game is gone; start over
            clearSession();
            showJoinPanel();
        }
        if (msg.errorType === 'removed') {
            clearSession();
            loadProfile(); // as above: removed from the game, not forgotten
            showJoinPanel();
            showRemoved();
        } else if (msg.errorType === 'wrongNick') {
            showJoinError(nickInput, t.player.nickTaken);
        } else {
            showJoinError(pinInput, t.player.pinWrong);
        }
        return;
    }

    const isReconnect = !!sessionId;
    socket.keepAlive(true); // in the game: nothing may get lost on the way
    gamePin = msg.pin;
    sessionId = msg.sessionId;
    playerNick = msg.nick;
    saveSession();
    saveProfile();

    if (isReconnect && currentPanel && currentPanel !== $('#joinPanel')) {
        if (answerPending && questionNumber !== resultNumber) {
            sendPlayerAnswer(); // picked while offline and the question may still be open
        }
        return;
    }
    showOwnAvatar();
    $('#readyTitle').textContent = format(t.player.ready, msg.nick);
    $('#readyText').textContent = isReconnect ? t.player.backText : t.player.readyText;
    showPanel($('#readyPanel'));
}

/** The host took this player out of the game, e.g. for its nick. Joining again is up to them. */
function handleRemoved() {
    socket.keepAlive(false);
    clearSession();
    // removed from this game only, e.g. someone who had to leave: the nickname and photo stay in the form,
    // for the next game or to join this one again (as a new player: the old session stays out)
    loadProfile();
    showJoinPanel();
    showRemoved();
}

function showRemoved() {
    message.textContent = t.player.removed;
    nickInput.focus();
}

/** A new question, or the open one sent again after reconnecting (with the time already gone). */
function handleQuestionBegin({question, number = null, time = 0, elapsed = 0, answer}: QuestBegin) {
    if (number !== null && number === questionNumber) {
        // still on screen, maybe already answered: only the clock and the pause come from the server
        if (answerPending && isColor(answer) && answer === currentAnswer) {
            answerPending = false; // the server has the answer
        }
        if (currentPanel === $('#questStartPanel')) {
            catchUpQuestion(time, elapsed);
        }
        return;
    }
    questionNumber = number;
    currentAnswer = null;
    answerPending = false;
    paused = false;
    currentQuestion = question;

    $('#questionText').textContent = question.question || t.player.pickAnswer;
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
    startTimeBar(time, elapsed);
    if (isColor(answer) && question[answer]) {
        // back after a reload: the answer given stays picked, and can still be changed
        acceptingAnswers = false;
        currentAnswer = answer;
        lockAnswers();
        setStatus(t.player.answerSent, format(t.player.youAnswered, describeAnswer(answer)));
    }
}

/**
 * The open question again after reconnecting. The host may have resumed meanwhile: the server sends the
 * pause after the question if it still holds, so the question is taken as running until then. The answer
 * picked stays.
 */
function catchUpQuestion(time: number, elapsed: number) {
    startTime = performance.now() - elapsed;
    startTimeBar(time, elapsed);
    if (paused) {
        pausedAt = performance.now(); // the server's time gone already leaves the pause out
        handleResume({number: questionNumber});
    }
}

/** The bar under the question shrinks as the time to answer runs out. */
function startTimeBar(time: number, elapsed: number) {
    timeBar?.cancel();
    timeBar = null;
    const bar = $('#timeLeftBar');
    const shown = typeof time === 'number' && time > 0;
    (bar.parentElement as HTMLElement).hidden = !shown;
    if (shown) {
        timeBar = bar.animate([{transform: 'scaleX(1)'}, {transform: 'scaleX(0)'}], {duration: time, easing: 'linear', fill: 'forwards'});
        timeBar.currentTime = Math.min(Math.max(0, Number(elapsed) || 0), time);
    }
}

/**
 * Everyone has answered: the question closes sooner. The bar shows the time that is left to change the
 * answer; the answer picked stays.
 */
function handleDeadline({number = null, time}: Deadline) {
    if (currentPanel !== $('#questStartPanel') || number !== questionNumber || typeof time !== 'number' || !(time > 0)) {
        return;
    }
    const gone = (paused ? pausedAt : performance.now()) - startTime;
    startTimeBar(time, gone);
    if (paused) {
        pauseTimeBar();
    }
}

/** Stops the bar where the question's clock stopped. A pause alone waits for the next frame, and the bar runs on until then. */
function pauseTimeBar() {
    if (timeBar) {
        timeBar.pause();
        timeBar.currentTime = pausedAt - startTime;
    }
}

/** The host paused the question: answers wait, and the clock stops. */
function handlePause({number = null}: PauseOrResume) {
    if (paused || currentPanel !== $('#questStartPanel') || (number !== null && number !== questionNumber)) {
        return;
    }
    paused = true;
    pausedAt = performance.now();
    pauseTimeBar();
    answerGrid.classList.add('paused');
    changeButton.hidden = true;
    for (const color of COLORS) {
        answerEls[color].setAttribute('aria-disabled', 'true');
    }
    setStatus(t.player.paused);
}

function handleResume({number = null}: PauseOrResume) {
    if (!paused || (number !== null && number !== questionNumber)) {
        return;
    }
    paused = false;
    startTime += performance.now() - pausedAt; // the time paused does not count
    timeBar?.play();
    answerGrid.classList.remove('paused');
    if (currentAnswer && !acceptingAnswers) {
        lockAnswers();
        setStatus(t.player.answerSent, format(t.player.youAnswered, describeAnswer(currentAnswer)));
    } else {
        for (const color of COLORS) {
            answerEls[color].removeAttribute('aria-disabled');
        }
        setStatus(currentAnswer ? t.player.pickNew : '');
    }
}

function handlePlayerAnswered(color: Color) {
    if (!acceptingAnswers || paused) {
        return;
    }
    acceptingAnswers = false;
    if (color !== currentAnswer) {
        // a new or changed answer: its time is what counts
        currentAnswer = color;
        answerTime = Math.round(performance.now() - startTime);
        sendPlayerAnswer();
        buzz(BUZZ.answer);
    }
    lockAnswers();
    setStatus(t.player.answerSent, format(t.player.youAnswered, describeAnswer(color)));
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
    setStatus(t.player.pickNew, format(t.player.yourAnswer, describeAnswer(currentAnswer)));
    answerEls[currentAnswer].focus();
}

function handleQuestionEnded({correctAnswer, number = null, results, answer}: QuestEnd) {
    if (number !== null && number === resultNumber) {
        return; // result already shown
    }
    resultNumber = number;
    acceptingAnswers = false;
    paused = false;
    answerGrid.classList.remove('paused');
    changeButton.hidden = true;

    // the answer the server has is the one that counts: sent after a reconnect, and with the results
    const result = ownResult(results);
    const recorded = isColor(answer) ? answer : result && 'answer' in result ? (isColor(result.answer) ? result.answer : null) : undefined;
    const missedQuestion = number !== null && number !== questionNumber;
    const pending = answerPending;
    answerPending = false;
    if (recorded === undefined ? missedQuestion || pending : !recorded && (missedQuestion || currentAnswer)) {
        // the question went by while the phone was disconnected, or the answer never got through
        showPanel($('#missedPanel'));
        return;
    }
    const given = recorded === undefined ? currentAnswer : recorded;
    const correct = given === correctAnswer;
    const panel = correct ? $('#correctAnswerPanel') : $('#wrongAnswerPanel');

    let detail = '';
    if (!correct && currentQuestion && correctAnswer) {
        detail = given
            ? format(t.player.rightAnswer, describeAnswer(correctAnswer))
            : format(t.player.timeUp, describeAnswer(correctAnswer));
    }
    $('.result-detail', panel).textContent = detail;
    $('.result-points', panel).textContent = !result ? '' : result.points > 0 ? format(t.player.points, result.points) : t.player.noPoints;
    showPanel(panel);
    buzz(correct ? BUZZ.correct : BUZZ.wrong);
}

/**
 * The big screen shows the scoreboard: where the player stands, how the place moved, the nearest rival,
 * a streak, and a short board of the leaders and the rivals around the player.
 */
function handleStanding({number = null, results}: StandingNews) {
    const result = ownResult(results);
    if (!result || (currentPanel === $('#standingPanel') && number === standingNumber)) {
        return; // a player who joined after the question, or the standing is on already
    }
    standingNumber = number;
    const players = Object.keys(results!).length;
    const before = count(result.previousPlace);
    const tookLead = result.place === 1 && before > 1;
    // alone in the game: the place all the same, as the big screen's scoreboard has it
    $('#standingTitle').textContent = result.place === 1 && players > 1
        ? (tookLead ? t.player.tookLead : t.player.lead)
        : format(t.player.placeOf, placeOrdinal(result.place), players);
    $('#standingScore').textContent = plural(lang, t.player.score, result.total);

    // about the player, not the leaders
    const stats: Stat[] = [];
    if (before > 0 && before !== result.place && !tookLead) {
        const up = result.place < before;
        stats.push({text: plural(lang, up ? t.player.up : t.player.down, Math.abs(before - result.place)), className: up ? 'up' : 'down'});
    }
    const rival = result.place === 1 ? neighbour(result.behind) : neighbour(result.ahead);
    if (rival) {
        stats.push({text: format(result.place === 1 ? t.player.ahead : t.player.behind, plural(lang, t.player.score, rival.gap), rival.nick)});
    }
    const asked = count(number);
    if (count(result.streak) >= 2) {
        stats.push({text: format(t.player.streak, count(result.streak))});
    } else if (asked > 1) {
        // also for a player alone in the game, who has no place or rival to hear about
        stats.push({text: format(t.player.rightOf, count(result.right), asked)});
    }
    showStats($('#standingStats'), stats);
    showBoard($('#standingBoard'), standingsOf(results));
    showPanel($('#standingPanel'));
}

interface Stat {
    text: string;
    className?: string;
}

function showStats(list: HTMLElement, stats: Stat[]) {
    list.replaceChildren(...stats.map(({text, className}) => {
        const item = document.createElement('li');
        item.textContent = text;
        if (className) {
            item.className = className;
        }
        return item;
    }));
}

interface Standing {
    nick: string;
    total: number;
    place: number;
}

// How many leaders the board shows, and how many rivals on either side of the player
const BOARD_LEADERS = 3;
const BOARD_RIVALS = 1;

/** The standings by the results of a question, highest first; equal totals share a place. */
function standingsOf(results: Record<string, Result> | undefined): Standing[] {
    return standingsFrom(Object.entries(results && typeof results === 'object' ? results : {})
        .map(([nick, result]) => [nick, result && typeof result === 'object' ? result.total : NaN]));
}

/** The standings by scores, highest first; equal totals share a place. Values that are no numbers are left out. */
function standingsFrom(entries: [string, unknown][]): Standing[] {
    const valid = entries.filter((entry): entry is [string, number] => Number.isFinite(entry[1]));
    const totals = valid.map(([, total]) => total);
    // equal totals keep the order they came in, as on the big screen
    return valid
        .map(([nick, total]) => ({nick, total, place: totals.filter((other) => other > total).length + 1}))
        .sort((a, b) => b.total - a.total);
}

/**
 * The rows of the board: the leaders on top, then, if places are left out, a gap, and the player with the
 * nearest rivals. Everyone, when that is only a few more.
 */
function boardRows(standings: Standing[], nick: string | undefined): (Standing | null)[] {
    const mine = standings.findIndex((standing) => standing.nick === nick);
    const shown = new Set<number>();
    for (let i = 0; i < Math.min(BOARD_LEADERS, standings.length); i++) {
        shown.add(i);
    }
    if (mine >= 0) {
        for (let i = Math.max(0, mine - BOARD_RIVALS); i <= Math.min(standings.length - 1, mine + BOARD_RIVALS); i++) {
            shown.add(i);
        }
    }
    const rows: (Standing | null)[] = [];
    let last = -1;
    for (const i of [...shown].sort((a, b) => a - b)) {
        if (i - last === 2) {
            rows.push(standings[i - 1]); // one place left out: show it rather than a gap
        } else if (i - last > 2) {
            rows.push(null);
        }
        rows.push(standings[i]);
        last = i;
    }
    return rows;
}

function showBoard(list: HTMLElement, standings: Standing[]) {
    // also for a player alone: the one row, as on the big screen
    const rows = boardRows(standings, playerNick);
    list.replaceChildren(...rows.map((standing) => {
        const item = document.createElement('li');
        if (!standing) {
            item.className = 'board-gap';
            item.setAttribute('aria-hidden', 'true');
            item.textContent = '⋯';
            return item;
        }
        if (standing.nick === playerNick) {
            item.className = 'me';
            item.setAttribute('aria-current', 'true');
        }
        for (const [className, text] of [['board-place', String(standing.place)], ['board-nick', standing.nick], ['board-score', String(standing.total)]]) {
            const span = document.createElement('span');
            span.className = className;
            span.textContent = text;
            item.append(span);
        }
        return item;
    }));
}

/** This player's result, from the results the server sent: untrusted, as all messages. */
function ownResult(results: Record<string, Result> | undefined): Result | undefined {
    const result = results && playerNick && Object.hasOwn(results, playerNick) ? results[playerNick] : undefined;
    return result && typeof result === 'object' && Number.isFinite(result.points) && Number.isFinite(result.total) && Number.isFinite(result.place)
        ? result : undefined;
}

/** A count from a message: a whole number of at least 0, else 0. */
function count(value: unknown) {
    return Number.isInteger(value) && (value as number) > 0 ? value as number : 0;
}

function neighbour(value: Neighbour | null | undefined) {
    return value && typeof value.nick === 'string' && value.nick && count(value.gap) > 0 ? value : null;
}

function handleQuizEnd(scores: Record<string, number> = {}, result?: Result, questions?: number) {
    socket.keepAlive(false);
    const ranking = Object.entries(scores).sort(([, a], [, b]) => b - a);
    const index = ranking.findIndex(([nick]) => nick === playerNick);
    const score = index >= 0 ? ranking[index][1] : 0;
    // equal totals share a place, as on the big screen
    const place = index >= 0 ? ranking.filter(([, other]) => other > score).length + 1 : 0;

    $('#playerPos').textContent = placeText(place, ranking.length);
    $('#playerScore').textContent = plural(lang, t.player.score, score);
    showStats($('#finalStats'), finalStats(place, scores, result, questions));
    showBoard($('#finalBoard'), standingsFrom(Object.entries(scores && typeof scores === 'object' ? scores : {})));
    showOwnAvatar(); // while the nick is still known: the initial, if no photo
    clearSession();
    showPanel($('#quizEndPanel'));
    // the screen changes colour: gold, silver or bronze for the top three, and the end colour for the rest
    document.body.classList.add('game-over');
    if (place >= 1 && place <= 3 && score > 0) {
        document.body.classList.add(`place${place}`);
    }
    if (place === 1 && score > 0) {
        buzz(BUZZ.won);
    }
}

// Vibrations, felt without looking at the phone: a tap for an answer sent, two quick ones for right, one long
// for wrong, and a little tune for the winner. Phones without vibration (iPhones) leave them out.
const BUZZ = {
    answer: 30,
    correct: [40, 60, 40],
    wrong: 300,
    won: [60, 50, 60, 50, 60, 120, 250]
};

function buzz(pattern: number | number[]) {
    if (document.visibilityState === 'visible') {
        navigator.vibrate?.(pattern);
    }
}

// SEND

function send(msg: {action: string; pin?: string; nick?: string; [key: string]: unknown}) {
    if (!msg.pin && gamePin) {
        msg.pin = gamePin;
    }
    if (!msg.nick && playerNick) {
        msg.nick = playerNick;
    }
    return socket.send(msg);
}

function sendJoin(nick: string, pin?: string, reconnectId?: string, photo?: string | null) {
    // the photo goes with the first join only: the game keeps it
    return send({action: 'join', role, nick, pin, reconnectId, ...(photo ? {avatar: photo} : {})});
}

// PHOTO

/** Makes a small square photo of a picture the player picked: the middle of it, as a JPEG. */
/**
 * A photo shared to the installed app from the phone's gallery (Android): the service worker kept it for
 * the join form. Not while in a game, whose photo is set.
 */
async function takeSharedPhoto() {
    const params = new URLSearchParams(location.search);
    if (params.get('share') !== 'ready') {
        return;
    }
    params.delete('share');
    history.replaceState(history.state, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
    try {
        const cache = await caches.open('xphoot-share');
        const shared = await cache.match('shared-photo');
        await cache.delete('shared-photo');
        if (shared && !playerNick) {
            const blob = await shared.blob();
            await pickPhoto(new File([blob], 'shared', {type: blob.type}));
        }
    } catch {
        // no cache storage: no photo
    }
}

async function pickPhoto(file: File) {
    readingPhoto = true;
    avatarFace.disabled = true;
    avatarPick.disabled = true;
    joinButton.disabled = true;
    // the side button says what happens, also while a photo is changed
    avatarRemove.hidden = true;
    avatarPick.hidden = false;
    avatarPick.textContent = t.player.photoReading;
    try {
        setAvatar(await makeAvatar(file));
        if (message.textContent === t.player.photoError) {
            message.textContent = '';
        }
    } catch {
        message.textContent = t.player.photoError;
    } finally {
        readingPhoto = false;
        avatarFace.disabled = false;
        avatarPick.disabled = false;
        joinButton.disabled = false;
        updatePhotoButtons();
        avatarFace.focus();
    }
}

async function makeAvatar(file: File) {
    if (!file.type.startsWith('image/')) {
        throw new Error('not a picture');
    }
    // turned upright by the photo's orientation
    const bitmap = await createImageBitmap(file);
    try {
        const side = Math.min(bitmap.width, bitmap.height);
        const canvas = document.createElement('canvas');
        canvas.width = AVATAR_SIZE;
        canvas.height = AVATAR_SIZE;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#fff'; // JPEG has no transparency
        context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
        context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
        for (const quality of [0.85, 0.7, 0.5, 0.3]) {
            const url = canvas.toDataURL('image/jpeg', quality);
            if (url.startsWith('data:image/jpeg;base64,') && url.length <= MAX_AVATAR_LENGTH) {
                return url;
            }
        }
        throw new Error('too big');
    } finally {
        bitmap.close();
    }
}

function setAvatar(url: string | null) {
    avatar = url;
    const preview = $<HTMLImageElement>('#avatarPreview');
    if (url) {
        preview.src = url;
    } else {
        preview.removeAttribute('src');
    }
    preview.hidden = !url;
    showFace();
    updatePhotoButtons();
}

/** The circle on the join form: the photo, or else the nick's first letter, or else a blank figure. */
function showFace() {
    const nick = avatar ? null : nickInput.value;
    showInitial($('#avatarFace'), nick);
    $('#avatarFace .avatar-blank').toggleAttribute('hidden', !!avatar || !!nick?.trim());
}

function updatePhotoButtons() {
    avatarFace.setAttribute('aria-label', avatar ? t.player.changePhoto : t.player.addPhoto);
    avatarPick.textContent = t.player.addPhoto;
    avatarPick.hidden = !!avatar;
    avatarRemove.hidden = !avatar;
}

/** The player's own photo on the status screens, or their initial in a circle, as on the big screen. */
function showOwnAvatar() {
    for (const face of $$('.own-avatar')) {
        const img = $<HTMLImageElement>('img', face);
        if (avatar) {
            img.src = avatar;
        } else {
            img.removeAttribute('src');
        }
        img.hidden = !avatar;
        showInitial(face, avatar ? null : playerNick ?? null);
    }
}

/** Sends the answer picked. It stays pending until the server confirms it: then a reconnect sends it again. */
function sendPlayerAnswer() {
    answerPending = true;
    send({action: 'playerAnswer', answer: currentAnswer, timeUsed: answerTime, number: questionNumber});
}

function handleAnswerAck({number, answer}: AnswerAck) {
    if (number === questionNumber && answer === currentAnswer) {
        answerPending = false;
    }
}

// DISPLAY

/** Shows a panel and moves focus to its heading so screen readers announce the change. */
function showPanel(panel: HTMLElement) {
    const previous = currentPanel;
    showOnly(panels, panel);
    currentPanel = panel;
    if (panel.id !== 'quizEndPanel') {
        document.body.classList.remove('game-over', 'place1', 'place2', 'place3');
    }
    if (previous && previous !== panel) {
        // the next game screen fades in (see .entering); the screen changes at once, so taps never wait for it
        panel.classList.remove('entering');
        void panel.offsetWidth; // starts the fade again
        panel.classList.add('entering');
    }
    const heading = $<HTMLHeadingElement | null>('h1', panel);
    if (panel.id !== 'joinPanel' && heading) {
        heading.focus({preventScroll: true});
    }
}

function layOutAnswerGrid() {
    let layout = 2;
    if (currentQuestion!.green) {
        layout = currentQuestion!.yellow ? 4 : 3;
    }
    answerGrid.classList.remove('answer-grid-2', 'answer-grid-3', 'answer-grid-4');
    answerGrid.classList.add(`answer-grid-${layout}`);

    for (const color of COLORS) {
        answerEls[color].hidden = !currentQuestion![color];
    }
}

/**
 * Short visible text, which always fits the answer bar, and details only screen readers announce
 * (sighted players see the chosen answer marked).
 */
function setStatus(text: string, detail = '') {
    const hidden = document.createElement('span');
    hidden.className = 'visually-hidden';
    hidden.textContent = detail ? ` ${detail}` : '';
    answerStatus.replaceChildren(text, hidden);
}

function describeAnswer(color: Color) {
    const text = currentQuestion?.[color];
    return text ? `${t.shape[color]}: ${text}` : t.shape[color];
}

/** How the game went for the player: right answers, the best streak, and the margin to the nearest rival. */
function finalStats(place: number, scores: Record<string, number>, result: Result | undefined, questions: unknown): Stat[] {
    if (!result || place === 0) {
        return [];
    }
    const stats: Stat[] = [];
    if (count(questions) > 0) {
        stats.push({text: format(t.player.rightOf, Math.min(count(result.right), count(questions)), count(questions))});
    }
    if (count(result.bestStreak) >= 2) {
        stats.push({text: format(t.player.bestStreak, count(result.bestStreak))});
    }
    const behind = neighbour(result.behind);
    const ahead = neighbour(result.ahead);
    if (place === 1 && behind) {
        stats.push({text: format(t.player.wonBy, plural(lang, t.player.score, behind.gap))});
    } else if (place > 1 && ahead) {
        // the place of the one just ahead: equal scores share a place
        const theirs = Object.values(scores).filter((score) => score > scores[ahead.nick]).length + 1;
        stats.push({text: format(t.player.fromPlace, plural(lang, t.player.score, ahead.gap), placeOrdinal(theirs))});
    }
    return stats;
}

function placeText(place: number, players: number) {
    if (place === 0) {
        return '';
    }
    if (place === 1) {
        return t.player.won;
    }
    return format(t.player.placeOf, placeOrdinal(place), players);
}

function placeOrdinal(number: number) {
    return ordinal(lang, t.player.ordinal, number);
}

function setConnectionStatus(text: string) {
    connection.textContent = text;
    if (!text) {
        wasDisconnected = false;
    }
}

// SESSION

function saveSession() {
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify({pin: gamePin, nick: playerNick, sessionId, avatar}));
    } catch {
        // storage unavailable (private mode); reconnect only works while the page stays open
    }
}

function restoreSession() {
    try {
        const saved: SavedSession | null = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null');
        if (saved?.pin && saved.nick && saved.sessionId && (!urlPin || urlPin === String(saved.pin))) {
            gamePin = saved.pin;
            playerNick = saved.nick;
            sessionId = saved.sessionId;
            nickInput.value = saved.nick;
            if (typeof saved.avatar === 'string' && saved.avatar.startsWith('data:image/jpeg;base64,')) {
                avatar = saved.avatar;
            }
        }
    } catch {
        // ignore unreadable storage
    }
}

/** Fills in the join form with the nickname and photo the phone remembers. */
function loadProfile() {
    try {
        const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null') as {nick?: unknown; avatar?: unknown} | null;
        if (typeof saved?.nick !== 'string' || !saved.nick.trim()) {
            return;
        }
        if (!nickInput.value) {
            nickInput.value = saved.nick.slice(0, nickInput.maxLength);
        }
        if (typeof saved.avatar === 'string' && saved.avatar.startsWith('data:image/jpeg;base64,') && saved.avatar.length <= MAX_AVATAR_LENGTH) {
            setAvatar(saved.avatar);
        } else {
            showFace();
        }
        remembered.hidden = false;
    } catch {
        // storage unavailable or unreadable: nothing remembered
    }
}

/** Remembers the nickname the game gave the player, and the photo, for the next game on this phone. */
function saveProfile() {
    try {
        localStorage.setItem(PROFILE_KEY, JSON.stringify({nick: playerNick, avatar}));
    } catch {
        // storage unavailable (private mode) or full: the next game starts blank
    }
}

type Colours = 'auto' | 'light' | 'dark';

/** The page in the colours picked, and the browser bar with it: the light or dark one, or as the phone is. */
function showColours(colours: Colours) {
    if (colours === 'auto') {
        delete document.documentElement.dataset.colours;
    } else {
        document.documentElement.dataset.colours = colours;
    }
    const forced = themeColours.find((meta) => meta.media.includes(colours))?.dataset.auto;
    themeColours.forEach((meta) => (meta.content = forced ?? meta.dataset.auto ?? meta.content));
    coloursButton.dataset.colours = colours;
    const names = {auto: t.player.coloursAuto, light: t.player.coloursLight, dark: t.player.coloursDark};
    coloursButton.setAttribute('aria-label', `${t.player.colours}: ${names[colours]}`);
    coloursButton.title = names[colours];
}

function forgetProfile() {
    remembered.hidden = true;
    try {
        localStorage.removeItem(PROFILE_KEY);
    } catch {
        // ignore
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
    let lock: WakeLockSentinel | null = null;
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
