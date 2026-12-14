// A whole game on a big screen, and a player's view of one.
const {test, expect} = require('@playwright/test');
const {openPage, openScreen, createGame, game, boardRows, PIN, SCREEN} = require('../helpers');

test('a big screen shows a game from the lobby to the final scoreboard', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const screen = await openScreen(context);
    const server = game(screen);
    const quiz = createGame(screen);
    expect(new URL(screen.url()).pathname, 'the code stays in the address').toBe(`/host.html/${SCREEN}`);
    expect(await screen.evaluate(() => [...document.querySelectorAll('#panels > div')].filter((d) => !d.hidden).map((d) => d.id)),
        'a big screen link shows nothing but the game: no form for a code first').toEqual([]);

    await quiz.join('alice', 'bob');
    await expect(screen.locator('#joinPanel')).toBeVisible();
    await expect(screen.locator('#pin')).toHaveText(PIN);
    await expect(screen.locator('#joinPlayersTitle')).toHaveText('2 players joined');
    await expect(screen.locator('#joinStart')).toHaveText('Get ready!');
    await expect(screen.locator('#players li')).toHaveText(['alice', 'bob']);
    await expect(screen.locator('button:visible'), 'no buttons: the remote control drives the game, and mutes it').toHaveCount(0);

    await quiz.start();
    await expect(screen.locator('#questionText')).toHaveText('Q1?');
    await expect(screen.locator('#answer-grid')).toHaveClass(/answer-grid-4/);
    await expect(screen.locator('#countdown .countdownValue')).toHaveText('20');
    await expect(screen.locator('#questionImage')).toBeVisible();

    quiz.wait(3000);
    await quiz.answer('alice', 'blue');
    await expect(screen.locator('.answerCountValue')).toHaveText('1');
    quiz.wait(2000);
    await quiz.answer('bob', 'red');
    await expect(screen.locator('.answerCountValue')).toHaveText('2');
    // seven-segment digits: two at least, every segment there, the unlit ones faint (a 2 lights 5 of 7)
    const segments = (selector) => screen.locator(selector).evaluate((el) => [...el.querySelectorAll('.segments g')]
        .map((digit) => [...digit.children].filter((s) => s.classList.contains('lit')).length + '/' + digit.children.length));
    expect(await segments('.answerCountValue')).toEqual(['0/7', '5/7']);
    expect(await screen.locator('.answerCountValue .segments')).toHaveAttribute('aria-hidden', 'true');
    // the seconds run down the grace period, in the same digits, and do not drop to a plain 0
    await expect(screen.locator('#countdown .countdownValue')).toHaveText('2');
    expect(await segments('#countdown .countdownValue')).toEqual(['0/7', '5/7']);

    // everyone answered: a 2 s grace period to change answers, then the screen tells the server the time is up
    const ticks = async () => (await server.sent()).filter((m) => m.action === 'tick');
    await screen.clock.runFor(1900);
    expect(await ticks()).toEqual([]);
    await expect(screen.locator('#countdown .countdownValue')).toHaveText('1');
    await screen.clock.runFor(200);
    expect(await ticks()).toEqual([{action: 'tick', pin: PIN, step: 2}]);
    await expect(screen.locator('#countdown .countdownValue')).toHaveText('0');
    expect(await segments('#countdown .countdownValue'), 'zero in the clock digits').toEqual(['0/7', '6/7']);
    quiz.wait(2000);
    await quiz.next();
    const bars = screen.locator('#answerChart li');
    await expect(bars).toHaveCount(4);
    await expect(bars.nth(0)).toHaveClass('bar-red');
    await expect(bars.nth(0).locator('.barCount')).toHaveText('1');
    await expect(bars.nth(1)).toHaveClass('bar-blue correct');
    await expect(bars.nth(1).locator('.barCount')).toHaveText('1');
    await expect(bars.nth(1)).toContainText('the right answer');
    await expect(bars.nth(2).locator('.barCount')).toHaveText('0');
    await expect(screen.locator('#answerChart figcaption')).toHaveText('Everyone answered');
    await expect(screen.locator('#answerBlue')).not.toHaveClass(/dimmed/);
    await expect(screen.locator('#answerRed')).toHaveClass(/dimmed/);

    await screen.clock.runFor(6100);
    expect((await ticks()).at(-1)).toEqual({action: 'tick', pin: PIN, step: 3});
    await quiz.next();
    // one board for the question's points and the standings
    await expect(screen.locator('.scoresHeaderText')).toHaveText('Scoreboard');
    await expect(screen.locator('#scoresPlayers .gained'), 'nothing for the question shows too').toHaveText(['+925', '+0']);
    await expect(screen.locator('#scoresPlayers .gained').first(), 'points won in green').toHaveCSS('color', 'rgb(46, 125, 50)');
    await expect(screen.locator('#scoresPlayers .gained.none'), 'none in black').toHaveCSS('color', 'rgb(26, 26, 26)');
    await screen.clock.runFor(1100); // the rows come in one by one
    await expect.poll(() => boardRows(screen)).toEqual(['alice +925 0', 'bob +0 0']);

    await quiz.next();
    await screen.clock.runFor(2000); // the same board moves to the new totals
    await expect(screen.locator('.scoresHeaderText')).toHaveText('Scoreboard');
    // the badges fade out in a Web Animation, which runs on real time, not on the page clock
    await expect.poll(() => boardRows(screen), 'the points went into the totals: no badges').toEqual(['alice 925', 'bob 0']);
    await quiz.next();
    await expect(screen.locator('#answer-grid')).toHaveClass(/answer-grid-2/);
    await expect(screen.locator('#answerGreen')).toBeHidden();
    await expect(screen.locator('.answerCountValue')).toHaveText('0');

    // nobody answers: the question ends when its time is up
    await screen.clock.runFor(20100);
    expect((await ticks()).at(-1)).toEqual({action: 'tick', pin: PIN, step: 6});
    await quiz.next();
    await expect(screen.locator('#answerChart figcaption')).toHaveText('0 of 2 answered');
    await quiz.next();
    expect(quiz.game.ended).toBe(true);
    await quiz.next();
    await screen.clock.runFor(2100);
    await expect(screen.locator('.scoresHeaderText')).toHaveText('Final Scoreboard');
    await expect.poll(() => boardRows(screen), 'the final scoreboard: the totals only').toEqual(['🥇 alice 925', 'bob 0']);
    await screen.clock.runFor(60000);
    expect((await ticks()).map((tick) => tick.step), 'the game is over: no more ticks').toEqual([2, 3, 6]);
    expect(screen.errors).toEqual([]);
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

    await server.receive({action: 'questBegin', number: 1, question: {question: 'Q', red: 'A', blue: 'B', green: 'C'}, time: 20000, elapsed: 5000});
    await expect(player.locator('#answer-grid')).toHaveClass(/answer-grid-3/);
    // the time left, as a bar under the question: three quarters of it, 5 s of 20 s gone
    await expect(player.locator('.time-left')).toBeVisible();
    const timeLeft = () => player.evaluate(() => {
        const bar = document.querySelector('#timeLeftBar');
        return bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width;
    });
    expect(await timeLeft()).toBeGreaterThan(0.7);
    expect(await timeLeft()).toBeLessThanOrEqual(0.75);
    await server.receive({action: 'pause', number: 1});
    const paused = await timeLeft();
    await player.waitForTimeout(300);
    expect(await timeLeft(), 'it stops while the host pauses').toBe(paused);
    await server.receive({action: 'resume', number: 1});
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
    await expect(player.locator('#correctAnswerPanel .result-place'), 'the place comes with the scoreboard').toHaveCount(0);
    // the big screen shows the scoreboard: the phone, where its player stands
    await server.receive({
        action: 'standing', number: 2,
        results: {alice: {points: 600, total: 600, place: 2}, bob: {points: 900, total: 900, place: 1}}
    });
    await expect(player.locator('#standingPanel')).toBeVisible();
    await expect(player.locator('#standingTitle')).toHaveText('2nd place of 2');
    await expect(player.locator('#standingScore')).toHaveText('600 points');
    await expect(player.locator('#standingBoard li')).toHaveCount(2);

    await server.receive({action: 'quizEnd', scores: {bob: 900, alice: 600}});
    await expect(player.locator('#playerPos')).toHaveText('2nd place of 2');
    // the screen changes colour when the game is over: silver for second
    await expect(player.locator('body')).toHaveClass(/game-over place2/);
    await expect(player.locator('body')).toHaveCSS('background-color', 'rgb(201, 206, 214)');
    expect(player.errors).toEqual([]);
});

test('a phone back after the host resumed is not left paused', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html');
    const server = game(player);
    await player.fill('#pin', '12345');
    await player.fill('#nick', 'alice');
    await player.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
    const question = {question: 'Q', red: 'A', blue: 'B', green: 'C', yellow: 'D'};
    await server.receive({action: 'questBegin', number: 1, question, time: 20000, elapsed: 2000});
    await player.click('#answerBlue');
    await server.receive({action: 'pause', number: 1});
    await expect(player.locator('#answerRed')).toHaveAttribute('aria-disabled', 'true');

    // offline while the host resumes; back, the server sends the open question and no pause
    await server.drop();
    await expect.poll(async () => (await server.last())?.reconnectId).toBe('s1');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's2'});
    await server.receive({action: 'questBegin', number: 1, question, time: 20000, elapsed: 6000});
    await expect(player.locator('#answer-grid')).not.toHaveClass(/paused/);
    await expect(player.locator('#answerStatus')).not.toHaveText(/paused/i);
    // the answer stays picked; changing it is possible again
    await expect(player.locator('#answerBlue')).toHaveAttribute('aria-pressed', 'true');
    await expect(player.locator('#changeAnswer')).toBeVisible();
    const timeLeft = await player.evaluate(() => {
        const bar = document.querySelector('#timeLeftBar');
        return bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width;
    });
    expect(timeLeft, 'the clock follows the server: 6 s of 20 s gone').toBeGreaterThan(0.6);
    expect(timeLeft).toBeLessThanOrEqual(0.7);

    // back while the host still pauses: the pause follows the question
    await server.drop();
    await expect.poll(async () => (await server.last())?.reconnectId).toBe('s2');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's3'});
    await server.receive({action: 'questBegin', number: 1, question, time: 20000, elapsed: 7000});
    await server.receive({action: 'pause', number: 1});
    await expect(player.locator('#answer-grid')).toHaveClass(/paused/);
    expect(player.errors).toEqual([]);
});

test('once everyone has answered, the phone shows the shorter time to change the answer', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html');
    const server = game(player);
    await player.fill('#pin', '12345');
    await player.fill('#nick', 'alice');
    await player.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
    await server.receive({action: 'questBegin', number: 1, question: {question: 'Q', red: 'A', blue: 'B'}, time: 20000, elapsed: 5000});
    await player.click('#answerBlue');
    const timeLeft = () => player.evaluate(() => {
        const bar = document.querySelector('#timeLeftBar');
        return bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width;
    });
    expect(await timeLeft()).toBeGreaterThan(0.7);

    // the last player answered 5 s in: 2 s more, 7 s in all
    await server.receive({action: 'deadline', number: 1, time: 7000});
    const left = await timeLeft();
    expect(left, 'about 2 s of 7 s left').toBeGreaterThan(0.2);
    expect(left).toBeLessThan(0.3);
    await expect(player.locator('#answerBlue'), 'the answer stays').toHaveAttribute('aria-pressed', 'true');
    await expect(player.locator('#changeAnswer')).toBeVisible();

    // a deadline for another question changes nothing
    await server.receive({action: 'deadline', number: 2, time: 1000});
    expect(await timeLeft()).toBeGreaterThan(0.15);
    expect(player.errors).toEqual([]);
});
