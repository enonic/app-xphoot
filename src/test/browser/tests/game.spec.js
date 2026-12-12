// A whole game on the host screen, and a player's view of one.
const {test, expect} = require('@playwright/test');
const {openPage, game, GAME} = require('../helpers');

test('host runs a game from joining to the final scoreboard', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const host = await openPage(context, '/host.html', {clock: true});
    const server = game(host);
    await host.clock.runFor(100);

    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    expect(await server.sent()).toEqual([{action: 'join', role: 'host', gameId: 'g1', hostPin: 'Quiz42', hostKey: expect.any(String)}]);
    await server.receive({action: 'joinAck', game: GAME, pin: '12345'});
    await server.receive({action: 'playerJoined', nick: 'alice'});
    await server.receive({action: 'playerJoined', nick: 'bob'});
    await expect(host.locator('#joinPanel')).toBeVisible();
    await expect(host.locator('#pin')).toHaveText('12345');
    await expect(host.locator('#joinPlayersTitle')).toHaveText('2 players joined');

    await host.click('#joinStart', {force: true});
    const begin = await server.last();
    expect(begin).toMatchObject({action: 'questBegin', number: 1, pin: '12345', question: {question: 'Q1?', image: 'img1'}});
    expect(begin.question.answer, 'the right answer stays on the host').toBeUndefined();
    await host.clock.runFor(500);
    await expect(host.locator('#questionText')).toHaveText('Q1?');
    await expect(host.locator('#answer-grid')).toHaveClass(/answer-grid-4/);

    await server.receive({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 3000, number: 1});
    await server.receive({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 3000, number: 1});
    await server.receive({action: 'playerAnswer', nick: 'bob', answer: 'red', timeUsed: 5000, number: 1});
    await expect(host.locator('.answerCountValue')).toHaveText('2');
    // the countdown font (woff2) loads
    expect(await host.evaluate(() => document.fonts.load('16px "Digital-7 Mono"').then((faces) => faces.map((f) => f.status)))).toEqual(['loaded']);

    // everyone answered: a 2 s grace period to change answers
    await host.clock.runFor(1900);
    expect((await server.last()).action).toBe('questBegin');
    await host.clock.runFor(200);
    expect(await server.last()).toMatchObject({
        action: 'questEnd', correctAnswer: 'blue',
        results: {alice: {points: 925, total: 925, place: 1}, bob: {points: 0, total: 0, place: 2}}
    });
    await host.clock.runFor(1200);
    const bars = host.locator('#answerChart li');
    await expect(bars).toHaveCount(4);
    await expect(bars.nth(0)).toHaveClass('bar-red');
    await expect(bars.nth(0).locator('.barCount')).toHaveText('1');
    await expect(bars.nth(1)).toHaveClass('bar-blue correct');
    await expect(bars.nth(1).locator('.barCount')).toHaveText('1');
    await expect(bars.nth(1)).toContainText('the right answer');
    await expect(bars.nth(2).locator('.barCount')).toHaveText('0');
    await expect(host.locator('#answerChart figcaption')).toHaveText('Everyone answered');

    await host.clock.runFor(6100);
    expect(await server.last()).toMatchObject({action: 'showScores'});
    await host.clock.runFor(1100);
    await expect(host.locator('.scoresHeaderText')).toHaveText(/Question Scores/);
    await expect(host.locator('#scoresPlayers')).toContainText('alice');
    await expect(host.locator('#scoresPlayers')).toContainText('925');

    await host.clock.runFor(5000 + 2100);
    await expect(host.locator('.scoresHeaderText')).toHaveText(/Scoreboard/);
    await host.clock.runFor(7100);
    expect(await server.last()).toMatchObject({action: 'questBegin', number: 2});
    await expect(host.locator('#answer-grid')).toHaveClass(/answer-grid-2/);
    await expect(host.locator('#answerGreen')).toBeHidden();

    // nobody answers: the question ends when its time is up
    await host.clock.runFor(20100);
    expect(await server.last()).toMatchObject({action: 'questEnd', correctAnswer: 'red'});
    await host.clock.runFor(6100);
    const end = await server.last();
    expect(end).toMatchObject({action: 'quizEnd', scores: {alice: 925, bob: 0}});
    await host.clock.runFor(5000 + 2100 + 1100);
    await expect(host.locator('.scoresHeaderText')).toHaveText(/Final Scoreboard/);
    await expect(host.locator('#scoresPlayers')).toContainText('alice925');
    expect(host.errors).toEqual([]);
});

test('player joins, answers and sees the result', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html');
    const server = game(player);
    await expect(player.locator('#joinPanel')).toBeVisible();

    await player.fill('#pin', '12345');
    await player.fill('#nick', 'alice');
    await player.press('#nick', 'Enter');
    expect(await server.last()).toEqual({action: 'join', role: 'player', nick: 'alice', pin: '12345'});
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
    await expect(player.locator('#readyPanel')).toBeVisible();
    await expect(player.locator('#readyTitle')).toHaveText("You're in, alice!");

    await server.receive({action: 'questBegin', number: 1, question: {question: 'Q', red: 'A', blue: 'B', green: 'C'}});
    await expect(player.locator('#answer-grid')).toHaveClass(/answer-grid-3/);
    await expect(player.locator('#answerYellow')).toBeHidden();
    // no answer: wrong
    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'red'});
    await expect(player.locator('#wrongAnswerPanel')).toBeVisible();

    await server.receive({action: 'questBegin', number: 2, question: {question: 'Q', red: 'A', blue: 'B', green: 'C', yellow: 'D'}});
    const before = await server.count();
    await player.click('#answerBlue');
    await player.click('#answerRed', {force: true});
    expect(await server.count() - before, 'one tap sends one answer; changing needs the change button').toBe(1);
    expect(await server.last()).toMatchObject({action: 'playerAnswer', answer: 'blue', pin: '12345', nick: 'alice'});
    await server.receive({
        action: 'questEnd', number: 2, correctAnswer: 'blue',
        results: {alice: {points: 600, total: 600, place: 2}, bob: {points: 900, total: 900, place: 1}}
    });
    await expect(player.locator('#correctAnswerPanel')).toBeVisible();
    await expect(player.locator('#correctAnswerPanel .result-points')).toHaveText('+600 points');
    await expect(player.locator('#correctAnswerPanel .result-place')).toHaveText('2nd place, 600 points');

    await server.receive({action: 'quizEnd', scores: {bob: 900, alice: 600}});
    await expect(player.locator('#playerPos')).toHaveText('2nd place of 2');
    expect(player.errors).toEqual([]);
});
