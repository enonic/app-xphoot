// The game controls (pause, next, mute) as the big screen shows them, time per question, and what
// phones see of them. The remote control's buttons are in remote.spec.js.
const {test, expect} = require('@playwright/test');
const {openPage, openScreen, createGame, game, PIN} = require('../helpers');

const TIMED_GAME = {
    id: 'g1', name: 'Timed quiz', questions: [
        {question: 'Q1?', red: 'A', blue: 'B', answer: 'blue', time: 10},
        {question: 'Q2?', red: 'A', blue: 'B', answer: 'red'}
    ]
};

const ticks = async (server) => (await server.sent()).filter((m) => m.action === 'tick');

test('the big screen follows the remote control: pause, the time left and mute', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const screen = await openScreen(context);
    const server = game(screen);
    const quiz = createGame(screen, {quiz: TIMED_GAME});
    await quiz.join('alice', 'bob');
    await expect(screen.locator('#joinPlayersTitle')).toHaveText('2 players joined');
    await expect(screen.locator('#players button'), 'players are removed on the remote control').toHaveCount(0);

    await quiz.start();
    // the question has 10 s: the countdown shows the seconds left
    const countdown = screen.locator('#countdown');
    await expect(countdown).toBeVisible();
    await expect(countdown.locator('.countdownValue')).toHaveText('10');
    await expect(countdown).toHaveAttribute('role', 'timer');
    quiz.wait(2500);
    await quiz.answer('alice', 'blue');
    await expect(screen.locator('.answerCount')).toHaveText(/^\s*1\s*answer\s*$/);

    // 3 s in, the host pauses for a while
    await screen.clock.runFor(3000);
    await expect(countdown.locator('.countdownValue')).toHaveText('7');
    quiz.wait(500);
    await quiz.pause();
    await expect(screen.locator('#pausedBanner')).toBeVisible();
    await screen.clock.runFor(30000);
    expect(await ticks(server), 'the question waits while paused').toEqual([]);
    await expect(countdown.locator('.countdownValue'), 'the countdown waits too').toHaveText('7');

    quiz.wait(30000);
    await quiz.pause();
    await expect(screen.locator('#pausedBanner')).toBeHidden();
    await screen.clock.runFor(2500);
    await expect(countdown.locator('.countdownValue')).toHaveText('5');
    await expect(countdown, 'the last seconds stand out').toHaveClass(/ending/);
    await screen.clock.runFor(4300);
    expect(await ticks(server), 'the paused time does not count').toEqual([]);
    await screen.clock.runFor(300);
    expect(await ticks(server)).toEqual([{action: 'tick', pin: PIN, step: 2}]);
    quiz.wait(7000);
    await quiz.next();
    await expect(countdown, 'no countdown once the question is over').toBeHidden();
    await quiz.next();
    // 2.5 s of 10 s used: 1000 - 2.5 / 10 * 500
    await expect(screen.locator('#scoresPlayers li .gained')).toHaveText(['+875']);

    // the host mutes the big screens from the remote control: they have no button of their own
    await expect(screen.locator('#muteButton')).toHaveCount(0);
    expect(await screen.evaluate(() => [questionAudio.muted, gameAudio.muted])).toEqual([false, false]);
    // the remote control's sound button: the big screen plays it over the music
    expect(await screen.evaluate(() => soundAudio.getAttribute('src'))).toBeNull();
    await server.receive({action: 'sound', pin: PIN});
    await expect.poll(() => screen.evaluate(() => soundAudio.getAttribute('src'))).toBe('/assets/audio/cheers.mp3');
    await quiz.mute();
    await expect.poll(() => screen.evaluate(() => [questionAudio.muted, gameAudio.muted, soundAudio.muted])).toEqual([true, true, true]);
    await quiz.mute();
    await expect.poll(() => screen.evaluate(() => [questionAudio.muted, gameAudio.muted])).toEqual([false, false]);
    expect(screen.errors).toEqual([]);
});

test('a question without its own time has 20 seconds', async ({browser}) => {
    const screen = await openScreen(await browser.newContext());
    const server = game(screen);
    const quiz = createGame(screen, {quiz: {...TIMED_GAME, questions: TIMED_GAME.questions.slice(1)}, nicks: ['alice']});
    await quiz.start();
    await expect(screen.locator('#countdown .countdownValue')).toHaveText('20');
    await screen.clock.runFor(19900);
    expect(await ticks(server)).toEqual([]);
    await screen.clock.runFor(200);
    expect(await ticks(server)).toEqual([{action: 'tick', pin: PIN, step: 2}]);
    expect(screen.errors).toEqual([]);
});

test('a phone shows its points and place, waits while paused, and leaves when removed', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html', {clock: true});
    const server = game(player);
    await player.clock.runFor(100);
    await player.fill('#pin', '12345');
    await player.fill('#nick', 'bob');
    await player.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'bob', sessionId: 's1'});

    await server.receive({action: 'questBegin', number: 1, question: {question: 'Q', red: 'A', blue: 'B'}});
    await player.clock.runFor(2000);
    await server.receive({action: 'pause', number: 1});
    await expect(player.locator('#answerStatus')).toContainText('Paused by the host');
    await expect(player.locator('#answerBlue')).toHaveAttribute('aria-disabled', 'true');
    const before = await server.count();
    await player.click('#answerBlue', {force: true});
    expect(await server.count(), 'no answers while paused').toBe(before);

    await player.clock.runFor(10000);
    await server.receive({action: 'resume', number: 1});
    await expect(player.locator('#answerBlue')).not.toHaveAttribute('aria-disabled', 'true');
    await player.clock.runFor(1000);
    await player.click('#answerBlue');
    const answer = await server.last();
    expect(answer).toMatchObject({action: 'playerAnswer', answer: 'blue'});
    expect(answer.timeUsed, 'the paused time does not count').toBeGreaterThanOrEqual(3000);
    expect(answer.timeUsed).toBeLessThan(3500);

    await server.receive({
        action: 'questEnd', number: 1, correctAnswer: 'red',
        results: {alice: {points: 900, total: 900, place: 1}, bob: {points: 0, total: 0, place: 2}}
    });
    await expect(player.locator('#wrongAnswerPanel .result-points')).toHaveText('No points this time');
    await server.receive({action: 'standing', number: 1, results: {alice: {points: 900, total: 900, place: 1}, bob: {points: 0, total: 0, place: 2}}});
    await expect(player.locator('#standingTitle')).toHaveText('2nd place of 2');

    await server.receive({
        action: 'questEnd', number: 2, correctAnswer: 'red',
        results: {alice: {points: 0, total: 900, place: 1}, bob: {points: 950, total: 950, place: 1}}
    });
    await expect(player.locator('#missedPanel')).toBeVisible();

    await server.receive({action: 'removed', pin: '12345'});
    await expect(player.locator('#joinPanel')).toBeVisible();
    await expect(player.locator('#message')).toContainText('The host removed you');
    await expect(player.locator('#nick'), 'removed from the game, not forgotten').toHaveValue('bob');
    expect(await player.evaluate(() => sessionStorage.getItem('xphoot-player'))).toBeNull();
    expect(player.errors).toEqual([]);
});

test('a phone the host removed while it slept cannot slip back in', async ({browser}) => {
    const player = await openPage(await browser.newContext(), '/player.html');
    const server = game(player);
    await player.fill('#pin', '12345');
    await player.fill('#nick', 'troll');
    await player.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'troll', sessionId: 's1'});
    await server.drop();
    await expect.poll(() => server.last()).toMatchObject({action: 'join', reconnectId: 's1'});
    await server.receive({action: 'joinAck', error: 'Removed', errorType: 'removed'});
    await expect(player.locator('#joinPanel')).toBeVisible();
    await expect(player.locator('#message')).toContainText('The host removed you');
    await expect(player.locator('#nick'), 'removed from the game, not forgotten').toHaveValue('troll');
    expect(player.errors).toEqual([]);
});
