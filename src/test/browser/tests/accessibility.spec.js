// Screens checked with axe, plus keyboard focus, labels and messages screen reader users depend on.
const {test, expect, devices} = require('@playwright/test');
const {openPage, openScreen, createGame, game, focused, expectAccessible} = require('../helpers');

test('player screens on a phone', async ({browser}) => {
    const context = await browser.newContext({...devices['iPhone 13']});
    const player = await openPage(context, '/index.html');
    await expectAccessible(player, 'front page');

    await player.goto('/player.html');
    const server = game(player);
    await expectAccessible(player, 'join');
    await player.click('#sendJoin');
    await expect(player.locator('#message')).toHaveText('Enter the 5-digit game PIN shown on the big screen.');
    expect(await focused(player), 'focus moves to the field to fix').toBe('pin');
    await expect(player.locator('#pin')).toHaveAttribute('aria-invalid', 'true');
    await expectAccessible(player, 'join error');

    await player.fill('#pin', '12a34');
    await expect(player.locator('#pin'), 'the PIN takes digits only').toHaveValue('1234');
    await player.fill('#pin', '12345');
    await player.press('#pin', 'Enter');
    expect(await focused(player), 'Enter in the PIN moves on to the nickname').toBe('nick');
    await player.fill('#nick', 'alice');
    await player.press('#nick', 'Enter');
    expect(await server.last()).toEqual({action: 'join', role: 'player', nick: 'alice', pin: '12345'});
    await expect(player.locator('#sendJoin')).toHaveText('Joining…');
    await expect(player.locator('#sendJoin')).toBeDisabled();

    await server.receive({action: 'joinAck', error: 'x', errorType: 'wrongNick'});
    await expect(player.locator('#message')).toHaveText('That nickname is taken in this game. Try another one.');
    expect(await focused(player)).toBe('nick');
    await expect(player.locator('#sendJoin')).toBeEnabled();
    await player.fill('#nick', 'alice2');
    await player.click('#sendJoin');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice2', sessionId: 's1'});
    await expect(player.locator('#readyPanel h1')).toHaveText("You're in, alice2!");
    expect(await focused(player)).toBe('readyTitle');
    await expectAccessible(player, 'ready');

    await server.receive({action: 'questBegin', number: 1, question: {question: 'Which planet is known as the Red Planet?', red: 'Venus', blue: 'Mars', green: 'Jupiter', yellow: 'Saturn'}});
    expect(await focused(player), 'the question is read out first').toBe('questionText');
    expect(await player.evaluate(() => document.querySelector('#answerBlue').innerText.replace(/\s+/g, ' ').trim()),
        'answers are named by shape, not only colour').toBe('Square: Mars');
    await expectAccessible(player, 'question');
    await player.click('#answerBlue');
    await expect(player.locator('#answerBlue')).toHaveAttribute('aria-pressed', 'true');
    await expect(player.locator('#answerStatus')).toContainText('Answer sent. Waiting for the others…');
    await expect(player.locator('#answerStatus')).toContainText('You answered Square: Mars.');
    await expectAccessible(player, 'answered');
    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'blue'});
    await expectAccessible(player, 'correct');

    await server.receive({action: 'questBegin', number: 2, question: {question: 'Is the Earth flat?', red: 'Yes', blue: 'No'}});
    await server.receive({action: 'questEnd', number: 2, correctAnswer: 'blue'});
    await expect(player.locator('#wrongAnswerPanel .result-detail')).toHaveText('Time ran out. The right answer was Square: No.');
    expect(await focused(player)).toBe('wrongTitle');
    await expectAccessible(player, 'wrong');

    // a reload mid-game rejoins with the stored session
    await player.reload();
    await expect.poll(server.sent).toEqual([{action: 'join', role: 'player', nick: 'alice2', pin: '12345', reconnectId: 's1'}]);
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice2', sessionId: 's2'});
    await expect(player.locator('#readyText')).toHaveText('You are back in the game. Wait for the next question.');

    await server.drop();
    await expect(player.locator('#connection')).toBeVisible();
    await expect(player.locator('#connection')).toHaveText('Connection lost. Reconnecting…');
    await expect(player.locator('#connection')).toHaveText('Reconnected', {timeout: 5000});

    await server.receive({action: 'quizEnd', scores: {a: 3000, b: 2500, alice2: 1200, c: 10}});
    await expect(player.locator('#playerPos')).toHaveText('3rd place of 4');
    await expect(player.locator('#playerScore')).toHaveText('1200 points');
    await expect(player.locator('body'), 'third: bronze').toHaveClass(/place3/);
    expect(await player.evaluate(() => sessionStorage.getItem('xphoot-player')), 'the session is forgotten after the game').toBeNull();
    await expectAccessible(player, 'end');
    expect(player.errors).toEqual([]);
});

test('joining from the QR code', async ({browser}) => {
    const host = await openScreen(await browser.newContext({viewport: {width: 1280, height: 800}}), {clock: false});
    const qrRequests = [];
    host.on('request', (r) => r.url().includes('/qrcode') && qrRequests.push(new URL(r.url()).search));
    await createGame(host).show();
    await expect(host.locator('#joinQr')).toBeVisible();
    expect(qrRequests).toContain('?pin=12345&size=600');

    const context = await browser.newContext({...devices['iPhone 13']});
    const player = await openPage(context, '/player.html?pin=12345');
    const server = game(player);
    await expect(player.locator('#pin'), 'the PIN from the link needs no typing').toBeHidden();
    expect(await focused(player)).toBe('nick');
    await player.keyboard.type('alice');
    await player.keyboard.press('Enter');
    expect(await server.sent()).toEqual([{action: 'join', role: 'player', nick: 'alice', pin: '12345'}]);
    await server.receive({action: 'joinAck', error: 'nf', errorType: 'wrongPin'});
    await expect(player.locator('#pin'), 'a wrong PIN from an old link can be fixed').toBeVisible();
    expect(await focused(player)).toBe('pin');

    // with text at 200 %, the join form still works
    await player.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
    await expect(player.locator('#sendJoin')).toBeVisible();
    expect(player.errors).toEqual([]);
});

test('big screen', async ({browser}) => {
    const empty = await openPage(await browser.newContext({viewport: {width: 1280, height: 800}}), '/host.html');
    await expectAccessible(empty, 'big screen asking for a code');

    const host = await openScreen(await browser.newContext({viewport: {width: 1280, height: 800}}), {clock: false});
    const quiz = createGame(host, {quiz: {id: 'g1', name: 'x', questions: [
        {question: 'Which planet is known as the Red Planet?', red: 'Venus', blue: 'Mars', green: 'Jupiter', yellow: 'Saturn', answer: 'blue'}]}});
    await quiz.join('a');
    await expect(host.locator('#players li')).toHaveText(['a']);
    await expectAccessible(host, 'big screen lobby');
    await quiz.start();
    await expect(host.locator('#questionText')).toHaveText('Which planet is known as the Red Planet?');
    await expectAccessible(host, 'big screen question');
    await quiz.answer('a', 'red');
    await quiz.next();
    await expect(host.locator('#answerChart')).toBeVisible();
    await host.waitForTimeout(500); // the wrong answers fade
    await expectAccessible(host, 'big screen answer chart');
    await quiz.pause();
    await expect(host.locator('#pausedBanner')).toBeVisible();
    await expectAccessible(host, 'big screen paused');
    expect(host.errors).toEqual([]);
});
