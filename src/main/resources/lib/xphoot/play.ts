// The rules of a game: its steps and how long each lasts, the scoring, and what the big screens, the
// remote control and the players are shown. Pure functions of the game record: the game hub applies
// them to the shared record (see games.ts) under the cluster-wide lock, then passes the news on.
//
// The server has no timers. Each step has a clock; the big screens and the remote control are told the
// time a step has left, and send a tick when it is up. The first tick that finds the step due moves the
// game on; the others find a new step that is not due yet.

export type Color = 'red' | 'blue' | 'green' | 'yellow';

export const COLORS: Color[] = ['red', 'blue', 'green', 'yellow'];

/** A question, as the game content has it. */
export interface Question extends Partial<Record<Color, string>> {
    question?: string;
    image?: string;
    audio?: unknown;
    /** Seconds to answer, if the question sets its own time. */
    time?: unknown;
    answer?: string;
}

/**
 * Where a game is: the lobby; a question; its answers; the points everyone got for it; the standings
 * before the next question; and the final standings, once the game is over.
 */
export type Phase = 'lobby' | 'question' | 'answers' | 'points' | 'standings' | 'over';

/** The step a game is in. It moves on once its duration has gone, not counting pauses; without one, it waits. */
export interface Step {
    id: number;
    phase: Phase;
    startedAt: number;
    duration: number | null;
    pausedAt: number | null;
}

/** A player's latest answer to the open question; players may change their answer. */
export interface Answer {
    answer: Color;
    timeUsed: number;
}

/** The nearest player above or below in the standings, and the points between them. */
export interface Neighbour {
    nick: string;
    gap: number;
}

/** How a player did on a question, and in the game so far, for their phone. */
export interface QuestionResult {
    points: number;
    total: number;
    place: number;
    // before the question; null after the first
    previousPlace: number | null;
    // the answer the server has from the player, or null
    answer: Color | null;
    // right answers so far, in a row now, and most in a row
    right: number;
    streak: number;
    bestStreak: number;
    // the nearest players with more and with fewer points; null when there is none
    ahead: Neighbour | null;
    behind: Neighbour | null;
}

/** A player's right answers so far. */
export interface PlayerRecord {
    right: number;
    streak: number;
    bestStreak: number;
}

/** Scores, by nick. */
export type Scores = Record<string, number>;

export interface Game {
    gameId: string;
    // the project of the site the game was started on: its results are saved there
    repository: string;
    // counts the changes, so clients can tell a state that comes late from a newer one
    revision: number;
    name: string;
    questions: Question[];
    // the PIN the host picked, in lower case: the remote control needs it
    hostPin: string;
    // wrong host PINs tried; at MAX_PIN_TRIES, no remote control can join any more
    pinTries?: number;
    // the code big screens show the game with: <host page>/<code>
    screen: string;
    // the remote control's session, or null while there is none: one at a time
    remote: string | null;
    // big screens showing the game
    screens: number;
    // in the order they joined
    nicks: string[];
    // nick -> player session id
    ids: Record<string, string>;
    step: Step;
    // the number of the current or last question, from 1; 0 in the lobby
    number: number;
    // milliseconds to answer the current question
    questionTime: number;
    // everyone has answered: the question closes after a short grace period
    closing: boolean;
    // to the current question, by nick
    answers: Record<string, Answer>;
    totals: Scores;
    // the totals before the last question, for the standings to move from
    previous: Scores;
    // for the last question
    points: Scores;
    results: Record<string, QuestionResult> | null;
    // right answers by nick; missing in games from before it was kept
    records?: Record<string, PlayerRecord>;
    // the last question is over: the results are saved, and the game stays only a while for players who reconnect
    ended: boolean;
    // the host turned the big screens' sound off
    muted: boolean;
}

export const QUESTION_TIME = 20000;
const MIN_QUESTION_TIME = 5000;
const MAX_QUESTION_TIME = 240000;
export const ANSWERS_TIME = 6000;
export const POINTS_TIME = 5000;
// the big screens show both on one board: the points on the standings before the question, which then
// move to the new standings
export const STANDINGS_TIME = 6000;
export const ALL_ANSWERED_GRACE_TIME = 2000;
// How much later than the server measured a player may report an answer: the question reaches phones
// a little after it starts on the server
const LATENCY_ALLOWANCE = 3000;
// How early a tick may come: a client's timer may fire a little before the server's clock says
const TICK_SLACK = 250;
// The highest score for one question (see score)
export const MAX_QUESTION_SCORE = 1000;

/** A new game, in its lobby. */
export const newGame = (fields: Pick<Game, 'gameId' | 'repository' | 'name' | 'questions' | 'hostPin' | 'screen' | 'remote'>, now: number): Game => ({
    ...fields,
    revision: 0,
    screens: 0,
    nicks: [],
    ids: {},
    step: {id: 1, phase: 'lobby', startedAt: now, duration: null, pausedAt: null},
    number: 0,
    questionTime: 0,
    closing: false,
    answers: {},
    totals: {},
    previous: {},
    points: {},
    results: null,
    records: {},
    ended: false,
    muted: false
});

/** Milliseconds to answer a question: its own time, or the default. */
export const questionTime = (question: Question) => {
    const seconds = Math.round(Number(question.time));
    return seconds > 0 ? Math.min(Math.max(seconds * 1000, MIN_QUESTION_TIME), MAX_QUESTION_TIME) : QUESTION_TIME;
};

/** 1000 points for a right answer at once, down to 500 at the last moment. */
export const score = (timeUsed: number, total: number) => {
    const timeLeft = total - Math.min(Math.max(timeUsed, 0), total);
    return Math.ceil((timeLeft / total) * 500) + 500;
};

/** Milliseconds the step has gone, not counting a pause. */
const elapsed = (step: Step, now: number) => Math.max(0, (step.pausedAt ?? now) - step.startedAt);

/** Milliseconds the step has left, or null if it waits. */
export const remaining = (step: Step, now: number) => (step.duration === null ? null : Math.max(0, step.duration - elapsed(step, now)));

const moveTo = (game: Game, phase: Phase, duration: number | null, now: number): Game => ({
    ...game,
    step: {id: game.step.id + 1, phase, startedAt: now, duration, pausedAt: null}
});

const beginQuestion = (game: Game, number: number, now: number): Game => {
    const time = questionTime(game.questions[number - 1]);
    return {...moveTo(game, 'question', time, now), number, questionTime: time, closing: false, answers: {}, points: {}, results: null};
};

/** Go!: from the lobby to the first question, once someone has joined. */
export const start = (game: Game, now: number) =>
    (game.step.phase === 'lobby' && game.nicks.length > 0 && game.questions.length > 0 ? beginQuestion(game, 1, now) : null);

/**
 * A player's answer to the open question. Its time comes from the server, but the time the phone
 * reports counts if it is a little less: the question reached the phone a little later. A changed
 * answer replaces the previous one, and its time counts. Once everyone has answered, the question
 * closes after a short grace period, so the last one can still change it.
 */
export const answer = (game: Game, nick: string, color: unknown, reported: unknown, number: unknown, now: number) => {
    const {step} = game;
    const question = game.questions[game.number - 1];
    // the number of the question the player answered: an answer a phone kept while offline may be for an earlier one
    if (Number(number) !== game.number || step.phase !== 'question' || step.pausedAt || !game.nicks.includes(nick)
        || !COLORS.includes(color as Color) || !question?.[color as Color]) {
        return null;
    }
    if (Object.hasOwn(game.answers, nick) && game.answers[nick].answer === color) {
        return null; // sent again, e.g. after a reconnect: the time of the first one counts
    }
    const gone = elapsed(step, now);
    // the question's time as it is now, shorter once everyone has answered; also when no tick has closed it yet
    if (gone >= (step.duration ?? game.questionTime)) {
        return null; // too late
    }
    const reportedTime = Number(reported);
    const timeUsed = Math.round(Number.isFinite(reportedTime) ? Math.min(gone, Math.max(reportedTime, gone - LATENCY_ALLOWANCE)) : gone);
    // fromEntries keeps any nick a key of its own, also "__proto__"
    const answers = Object.fromEntries([...Object.entries(game.answers), [nick, {answer: color as Color, timeUsed}]]);
    const everyone = game.nicks.every((n) => Object.hasOwn(answers, n));
    const closing = game.closing || everyone;
    return {
        ...game,
        answers,
        closing,
        // the question's clock ends the grace period from now
        step: closing && !game.closing ? {...step, duration: Math.min(step.duration!, gone + ALL_ANSWERED_GRACE_TIME)} : step
    };
};

/** Scores the latest answer of each player, and closes the question. */
const closeQuestion = (game: Game, now: number): Game => {
    const correct = game.questions[game.number - 1]?.answer;
    const points = Object.fromEntries(game.nicks.map((nick) => {
        const given = Object.hasOwn(game.answers, nick) ? game.answers[nick] : null;
        return [nick, given && given.answer === correct ? score(given.timeUsed, game.questionTime) : 0];
    }));
    const totals = Object.fromEntries(game.nicks.map((nick) => [nick, own(game.totals, nick) + points[nick]]));
    const before = Object.fromEntries(game.nicks.map((nick) => [nick, own(game.totals, nick)]));
    const records = Object.fromEntries(game.nicks.map((nick) => {
        const record = game.records && Object.hasOwn(game.records, nick) ? game.records[nick] : {right: 0, streak: 0, bestStreak: 0};
        const given = Object.hasOwn(game.answers, nick) ? game.answers[nick] : null;
        const right = !!given && given.answer === correct;
        const streak = right ? record.streak + 1 : 0;
        return [nick, {right: record.right + (right ? 1 : 0), streak, bestStreak: Math.max(record.bestStreak, streak)}];
    }));
    const results: Record<string, QuestionResult> = Object.fromEntries(game.nicks.map((nick) => [nick, {
        points: points[nick],
        total: totals[nick],
        place: placeIn(totals, nick),
        previousPlace: game.number > 1 ? placeIn(before, nick) : null,
        answer: Object.hasOwn(game.answers, nick) ? game.answers[nick].answer : null,
        ...records[nick],
        ...neighbours(totals, nick)
    }]));
    return {...moveTo(game, 'answers', ANSWERS_TIME, now), closing: false, previous: game.totals, totals, points, results, records};
};

/** A player's place by the scores: equal scores share a place. */
const placeIn = (scores: Scores, nick: string) => Object.values(scores).filter((other) => other > scores[nick]).length + 1;

/** The nearest players with more and with fewer points than a player, and how many. */
const neighbours = (scores: Scores, nick: string) => {
    const mine = scores[nick];
    let ahead: Neighbour | null = null;
    let behind: Neighbour | null = null;
    for (const [other, score] of Object.entries(scores)) {
        if (score > mine && (!ahead || score - mine < ahead.gap)) {
            ahead = {nick: other, gap: score - mine};
        } else if (score < mine && (!behind || mine - score < behind.gap)) {
            behind = {nick: other, gap: mine - score};
        }
    }
    return {ahead, behind};
};

/** The final scores, and how each player did over the game, for their phone. */
const quizEnd = (game: Game, pin: string) => ({
    action: 'quizEnd', pin, scores: game.totals, results: game.results ?? undefined, questions: game.questions.length
});

/** How a player stands after the question, while the big screens show the scoreboard. */
const standing = (game: Game, pin: string) => ({action: 'standing', pin, number: game.number, results: game.results ?? undefined});

/** Whether there are questions after the current one. */
export const moreQuestions = (game: Game) => game.number < game.questions.length;

/**
 * The next step of the game: after a question its answers, then the points everyone got for it, then
 * the standings, and the next question. After the last question's points come the final standings,
 * and the game is over. Null if the game waits (in the lobby, or once it is over).
 */
export const advance = (game: Game, now: number): Game | null => {
    switch (game.step.phase) {
    case 'question':
        return closeQuestion(game, now);
    case 'answers':
        return {...moveTo(game, 'points', POINTS_TIME, now), ended: game.ended || !moreQuestions(game)};
    case 'points':
        return moreQuestions(game) ? moveTo(game, 'standings', STANDINGS_TIME, now) : moveTo(game, 'over', null, now);
    case 'standings':
        return beginQuestion(game, game.number + 1, now);
    default:
        return null;
    }
};

/** A tick from a client: moves the game on if the step it ticks for is up. */
export const tick = (game: Game, stepId: unknown, now: number) => {
    const {step} = game;
    const due = step.id === stepId && step.duration !== null && !step.pausedAt && elapsed(step, now) >= step.duration - TICK_SLACK;
    return due ? advance(game, now) : null;
};

/** Pauses the step's clock, or lets it go on from where it stopped. Null when there is no clock. */
export const togglePause = (game: Game, now: number): Game | null => {
    const {step} = game;
    if (step.duration === null) {
        return null;
    }
    return {
        ...game,
        step: step.pausedAt
            ? {...step, startedAt: step.startedAt + now - step.pausedAt, pausedAt: null}
            : {...step, pausedAt: now}
    };
};

/** Turns the big screens' sound off, or on again. */
export const toggleMute = (game: Game): Game => ({...game, muted: !game.muted});

/** Goes on to the next step at once: closes the question, or leaves the answers or the scores. */
export const next = (game: Game, now: number) => {
    if (game.step.duration === null) {
        return null;
    }
    const going = game.step.pausedAt ? togglePause(game, now)! : game;
    return advance(going, now);
};

/** The question for the players: without its answer. */
export const playerQuestion = (question: Question | undefined) => {
    const {answer: hidden, ...rest} = question ?? {};
    return rest;
};

/** How many picked each answer of the current question. */
export const answerCounts = (game: Game) => {
    const counts: Record<Color, number> = {red: 0, blue: 0, green: 0, yellow: 0};
    for (const {answer: color} of Object.values(game.answers)) {
        counts[color]++;
    }
    return counts;
};

/**
 * What the big screens show: the step and its clock, the question (with its answer once it is over),
 * the players and their scores. Sent on every change; the id of the step tells a new step from news
 * in the same one.
 */
export const screenState = (game: Game, pin: string, now: number) => {
    const {step} = game;
    const question = game.questions[game.number - 1];
    const asking = step.phase === 'question';
    return {
        pin,
        revision: game.revision ?? 0,
        gameId: game.gameId,
        name: game.name,
        phase: step.phase,
        step: step.id,
        remaining: remaining(step, now),
        duration: step.duration,
        paused: !!step.pausedAt,
        muted: game.muted,
        number: game.number,
        questions: game.questions.length,
        // the next question's image and music, to fetch ahead
        nextQuestion: playerQuestion(game.questions[game.number]),
        question: question && (asking ? playerQuestion(question) : question),
        questionTime: game.questionTime,
        closing: game.closing,
        players: game.nicks,
        answered: Object.keys(game.answers).length,
        counts: asking ? null : answerCounts(game),
        points: game.points,
        totals: game.totals,
        previous: game.previous
    };
};

/** What the remote control shows, and which of its buttons work. */
export const remoteState = (game: Game, now: number) => {
    const {step} = game;
    const phase = {lobby: 'lobby', question: 'question', answers: 'answers', points: 'scores', standings: 'scores', over: 'over'}[step.phase];
    return {
        phase,
        revision: game.revision ?? 0,
        step: step.id,
        remaining: remaining(step, now),
        question: game.number,
        questions: game.questions.length,
        answered: step.phase === 'question' ? Object.keys(game.answers).length : 0,
        players: game.nicks,
        paused: !!step.pausedAt,
        muted: game.muted,
        screens: game.screens,
        canPause: step.duration !== null,
        canNext: step.duration !== null
    };
};

/**
 * What a player who (re)joins missed (phones drop the connection when the screen locks): the open
 * question, with the time gone and whether it is paused; the last result, and the standing once the
 * scoreboard is up; or the final scores.
 */
export const catchUp = (game: Game, pin: string, reconnect: boolean, now: number, nick?: string): object[] => {
    const {step} = game;
    // the player's own answer to the question, so a reloaded phone shows it again and is judged by it
    const answer = nick && Object.hasOwn(game.answers, nick) ? game.answers[nick].answer : undefined;
    if (game.ended) {
        return [quizEnd(game, pin)];
    }
    if (step.phase === 'question') {
        // the question's time as it is now: shorter once everyone has answered
        const time = step.duration ?? game.questionTime;
        const begin = {action: 'questBegin', pin, number: game.number, question: playerQuestion(game.questions[game.number - 1]), time, elapsed: elapsed(step, now), answer};
        return step.pausedAt ? [begin, {action: 'pause', pin, number: game.number}] : [begin];
    }
    if (game.number > 0 && reconnect) {
        const end = {action: 'questEnd', pin, number: game.number, correctAnswer: game.questions[game.number - 1]?.answer, results: game.results ?? undefined, answer};
        return step.phase === 'answers' ? [end] : [end, standing(game, pin)];
    }
    return [];
};

/** What the players are told when the game moves from one step to the next. */
export const playerNews = (before: Game, after: Game, pin: string): object[] => {
    const {step} = after;
    if (step.id === before.step.id) {
        // the same step: paused or going on
        if (step.phase === 'question' && !!step.pausedAt !== !!before.step.pausedAt) {
            return [{action: step.pausedAt ? 'pause' : 'resume', pin, number: after.number}];
        }
        if (step.phase === 'question' && after.closing && !before.closing) {
            // everyone has answered: the question closes sooner, and answers can be changed until then only
            return [{action: 'deadline', pin, number: after.number, time: step.duration}];
        }
        return [];
    }
    if (step.phase === 'question') {
        return [{action: 'questBegin', pin, number: after.number, question: playerQuestion(after.questions[after.number - 1]), time: after.questionTime, elapsed: 0}];
    }
    if (step.phase === 'answers') {
        return [{action: 'questEnd', pin, number: after.number, correctAnswer: after.questions[after.number - 1]?.answer, results: after.results}];
    }
    if (after.ended && !before.ended) {
        return [quizEnd(after, pin)];
    }
    if (step.phase === 'points') {
        // the big screens show the scoreboard: the phones show where their player stands
        return [standing(after, pin)];
    }
    return [];
};

const own = (scores: Scores, nick: string) => (Object.hasOwn(scores, nick) ? scores[nick] : 0);
