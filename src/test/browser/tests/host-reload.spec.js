// The big screen page: it asks for the screen code of a game, and a reload shows the same game again,
// wherever it is: the server keeps the game.
const {test, expect} = require('@playwright/test');
const {openPage, openScreen, createGame, game, PIN, SCREEN, GAME} = require('../helpers');

/** Reloads; the page joins with the code it showed, and the server answers. */
const reload = async (screen) => {
    await screen.reload();
    await screen.clock.runFor(100);
    const sent = await game(screen).sent();
    expect(sent.find((m) => m.action === 'join'), 'the page shows the same game again').toEqual({action: 'join', role: 'screen', screen: SCREEN});
    await game(screen).receive({action: 'joinAck', pin: PIN, name: GAME.name, gameId: GAME.id});
};

test('a reload in the lobby shows the players, also those who joined meanwhile', async ({browser}) => {
    const screen = await openScreen(await browser.newContext());
    const quiz = createGame(screen, {nicks: ['alice', 'bob']});
    await quiz.show();
    await expect(screen.locator('#players li')).toHaveText(['alice', 'bob']);

    await reload(screen);
    await quiz.join('carol');
    await expect(screen.locator('#joinPanel')).toBeVisible();
    await expect(screen.locator('#pin')).toHaveText(PIN);
    await expect(screen.locator('#players li')).toHaveText(['alice', 'bob', 'carol']);
    expect(screen.errors).toEqual([]);
});

test('a reload during a question goes on with its time and answers', async ({browser}) => {
    const screen = await openScreen(await browser.newContext());
    const quiz = createGame(screen, {nicks: ['alice', 'bob']});
    await quiz.start();
    quiz.wait(3000);
    await quiz.answer('alice', 'blue');
    quiz.wait(5000);

    await reload(screen);
    await quiz.show();
    await expect(screen.locator('#questionPanel')).toBeVisible();
    await expect(screen.locator('#questionText')).toHaveText('Q1?');
    await expect(screen.locator('.answerCountValue')).toHaveText('1');
    await expect(screen.locator('.countdownValue')).toHaveText('12');
    await screen.clock.runFor(12100);
    expect((await game(screen).sent()).filter((m) => m.action === 'tick')).toEqual([{action: 'tick', pin: PIN, step: 2}]);
    expect(screen.errors).toEqual([]);
});

test('a reload while paused stays paused', async ({browser}) => {
    const screen = await openScreen(await browser.newContext());
    const quiz = createGame(screen, {nicks: ['alice']});
    await quiz.start();
    quiz.wait(2000);
    await quiz.pause();
    await reload(screen);
    await quiz.show();
    await expect(screen.locator('#pausedBanner')).toBeVisible();
    await screen.clock.runFor(60000);
    await expect(screen.locator('.countdownValue')).toHaveText('18');
    expect((await game(screen).sent()).filter((m) => m.action === 'tick')).toEqual([]);
    expect(screen.errors).toEqual([]);
});

test('a big screen that comes in after a question shows its answers', async ({browser}) => {
    const screen = await openScreen(await browser.newContext());
    const quiz = createGame(screen, {nicks: ['alice', 'bob']});
    await quiz.start();
    quiz.wait(3000);
    await quiz.answer('alice', 'blue');
    await quiz.next();
    await reload(screen);
    await quiz.show();
    await expect(screen.locator('#questionText')).toHaveText('Q1?');
    await expect(screen.locator('#answerChart figcaption')).toHaveText('1 of 2 answered');
    await expect(screen.locator('#answerChart li.correct')).toHaveClass('bar-blue correct');
    await expect(screen.locator('#countdown')).toBeHidden();
    expect(screen.errors).toEqual([]);
});

test('the page asks for the screen code of a game to show', async ({browser}) => {
    const screen = await openPage(await browser.newContext(), '/host.html');
    const server = game(screen);
    await expect(screen.locator('#screenCode')).toBeFocused();
    await expect(screen.locator('#hostGame a')).toHaveAttribute('href', 'http://localhost/remote.html');
    await screen.waitForTimeout(100);
    expect(await server.sent(), 'nothing to show yet').toEqual([]);

    await screen.fill('#screenCode', 'K3X9');
    await screen.press('#screenCode', 'Enter');
    await expect(screen.locator('#codeError')).toHaveText('Enter the screen code: 8 letters and digits.');
    await expect(screen.locator('#screenCode')).toHaveAttribute('aria-invalid', 'true');
    expect(await server.sent()).toEqual([]);

    await screen.fill('#screenCode', 'ZZZZZZZZ');
    await screen.click('#showScreen');
    expect(await server.last()).toEqual({action: 'join', role: 'screen', screen: 'zzzzzzzz'});
    await server.receive({action: 'joinAck', error: 'No game has that screen code', errorType: 'wrongScreen'});
    await expect(screen.locator('#codeError')).toHaveText('No running game has that screen code.');

    await screen.fill('#screenCode', SCREEN.toUpperCase());
    await screen.press('#screenCode', 'Enter');
    expect(await server.last()).toEqual({action: 'join', role: 'screen', screen: SCREEN});
    await server.receive({action: 'joinAck', pin: PIN, name: GAME.name, gameId: GAME.id});
    await createGame(screen).show();
    await expect(screen.locator('#joinPanel')).toBeVisible();
    await expect(screen.locator('#codeError')).toBeHidden();
    expect(new URL(screen.url()).pathname, 'the code goes in the address, for a reload or a bookmark').toBe(`/host.html/${SCREEN}`);
    expect(screen.errors).toEqual([]);
});

test('a big screen link to a game that is gone asks for another code', async ({browser}) => {
    const screen = await openPage(await browser.newContext(), '/host.html/zzzzzzzz');
    const server = game(screen);
    await expect.poll(() => server.last()).toEqual({action: 'join', role: 'screen', screen: 'zzzzzzzz'});
    await server.receive({action: 'joinAck', error: 'No game has that screen code', errorType: 'wrongScreen'});
    await expect(screen.locator('#selectPanel')).toBeVisible();
    await expect(screen.locator('#codeError')).toHaveText('No running game has that screen code.');
    await expect(screen.locator('#screenCode')).toBeFocused();

    // and forgets it: a reload asks again
    expect(new URL(screen.url()).pathname).toBe('/host.html');
    await screen.reload();
    await screen.waitForTimeout(200);
    expect(await server.sent()).toEqual([]);
    expect(screen.errors).toEqual([]);
});
