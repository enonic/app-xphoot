// The host's game controls (remove from the lobby, pause, next, mute), time per question, and what
// phones see of them.
const {test, expect} = require('@playwright/test');
const {openPage, game} = require('../helpers');

const TIMED_GAME = {
    id: 'g1', name: 'Timed quiz', questions: [
        {question: 'Q1?', red: 'A', blue: 'B', answer: 'blue', time: 10},
        {question: 'Q2?', red: 'A', blue: 'B', answer: 'red'}
    ]
};

const actions = async (server) => (await server.sent()).map((m) => m.action);

test('host removes a player, pauses, skips and mutes', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const host = await openPage(context, '/host.html', {clock: true});
    const server = game(host);
    await host.clock.runFor(100);

    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', game: TIMED_GAME, pin: '12345'});
    for (const nick of ['alice', 'bob', 'troll']) {
        await server.receive({action: 'playerJoined', nick});
    }
    await expect(host.locator('#joinPlayersTitle')).toHaveText('3 players joined');
    await expect(host.locator('#hostControls'), 'no game controls in the lobby').toBeHidden();

    await host.click('button[aria-label="Remove troll"]');
    expect(await server.last()).toEqual({action: 'removePlayer', nick: 'troll', pin: '12345'});
    await expect(host.locator('#players li')).toHaveText(['alice×', 'bob×']);
    await expect(host.locator('#joinPlayersTitle')).toHaveText('2 players joined');

    await host.click('#joinStart', {force: true});
    await expect(host.locator('#hostControls')).toBeVisible();
    expect(await server.last()).toMatchObject({action: 'questBegin', number: 1, question: {time: 10}});

    // the question has 10 s: the countdown shows the seconds left
    const countdown = host.locator('#countdown');
    await expect(countdown).toBeVisible();
    await expect(countdown.locator('.countdownValue')).toHaveText('10');
    await expect(countdown).toHaveAttribute('role', 'timer');
    await server.receive({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 2500, number: 1});
    await expect(host.locator('.answerCount')).toHaveText(/^\s*1\s*answer\s*$/);

    // 3 s in, the host pauses for a while
    await host.clock.runFor(3000);
    await expect(countdown.locator('.countdownValue')).toHaveText('7');
    await host.keyboard.press('p');
    expect(await server.last()).toMatchObject({action: 'pause', pin: '12345'});
    await expect(host.locator('#pausedBanner')).toBeVisible();
    await expect(host.locator('#pauseButton')).toHaveAttribute('aria-pressed', 'true');
    await host.clock.runFor(30000);
    expect(await server.last(), 'the question waits while paused').toMatchObject({action: 'pause'});
    await expect(countdown.locator('.countdownValue'), 'the countdown waits too').toHaveText('7');

    await host.click('#pauseButton');
    expect(await server.last()).toMatchObject({action: 'resume'});
    await expect(host.locator('#pausedBanner')).toBeHidden();
    await host.clock.runFor(2500);
    await expect(countdown.locator('.countdownValue')).toHaveText('5');
    await expect(countdown, 'the last seconds stand out').toHaveClass(/ending/);
    await host.clock.runFor(4300);
    expect((await server.last()).action, 'the paused time does not count').toBe('resume');
    await host.clock.runFor(300);
    expect(await server.last()).toMatchObject({
        action: 'questEnd', correctAnswer: 'blue',
        // 2.5 s of 10 s used: 1000 - 2.5 / 10 * 500
        results: {alice: {points: 875, total: 875, place: 1}, bob: {points: 0, total: 0, place: 2}}
    });
    await expect(countdown, 'no countdown once the question is over').toBeHidden();

    // Next leaves the answers at once, and the question scores after them
    await host.keyboard.press('n');
    expect(await server.last()).toMatchObject({action: 'showScores'});
    await host.click('#nextButton');
    await host.clock.runFor(2100); // the scores fade out
    await expect(host.locator('.scoresHeaderText')).toHaveText('Scoreboard');
    await host.keyboard.press('n');
    expect(await server.last()).toMatchObject({action: 'questBegin', number: 2});

    // Next while paused: the phones hear of the resume before the question ends
    await host.keyboard.press('p');
    await host.keyboard.press('n');
    expect((await actions(server)).slice(-3)).toEqual(['pause', 'resume', 'questEnd']);
    await expect(host.locator('#pausedBanner')).toBeHidden();

    await host.keyboard.press('m');
    await expect(host.locator('#muteButton')).toHaveAttribute('aria-pressed', 'true');
    expect(await host.evaluate(() => [questionAudio.muted, gameAudio.muted])).toEqual([true, true]);
    expect(await host.evaluate(() => localStorage.getItem('xphoot-muted'))).toBe('1');

    // the last question ends the quiz
    await host.keyboard.press('n');
    expect(await server.last()).toMatchObject({action: 'quizEnd', scores: {alice: 875, bob: 0}});
    expect(host.errors).toEqual([]);
});

test('a question without its own time has 20 seconds', async ({browser}) => {
    const host = await openPage(await browser.newContext(), '/host.html', {clock: true});
    const server = game(host);
    await host.clock.runFor(100);
    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', game: {...TIMED_GAME, questions: TIMED_GAME.questions.slice(1)}, pin: '12345'});
    await server.receive({action: 'playerJoined', nick: 'alice'});
    await host.click('#joinStart', {force: true});
    await host.clock.runFor(19900);
    expect((await server.last()).action).toBe('questBegin');
    await host.clock.runFor(200);
    expect((await server.last()).action).toBe('questEnd');
    expect(host.errors).toEqual([]);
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
    await expect(player.locator('#wrongAnswerPanel .result-place')).toHaveText('2nd place, 0 points');

    await server.receive({
        action: 'questEnd', number: 2, correctAnswer: 'red',
        results: {alice: {points: 0, total: 900, place: 1}, bob: {points: 950, total: 950, place: 1}}
    });
    await expect(player.locator('#missedPanel')).toBeVisible();

    await server.receive({action: 'removed', pin: '12345'});
    await expect(player.locator('#joinPanel')).toBeVisible();
    await expect(player.locator('#message')).toContainText('The host removed you');
    await expect(player.locator('#nick')).toHaveValue('');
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
    expect(player.errors).toEqual([]);
});
