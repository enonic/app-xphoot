// A reloaded host page goes on with its game: the server keeps it running, the page keeps its state
const {test, expect} = require('@playwright/test');
const {openPage, game, GAME} = require('../helpers');

/** Opens the host, starts a game on pin 12345 with alice and bob. */
const startGame = async (context) => {
    const host = await openPage(context, '/host.html', {clock: true});
    const server = game(host);
    await host.clock.runFor(100);
    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', game: GAME, pin: '12345'});
    await server.receive({action: 'playerJoined', nick: 'alice'});
    await server.receive({action: 'playerJoined', nick: 'bob'});
    return {host, server};
};

/** Reloads, accepting the browser's leave prompt, and returns the join the page sends. */
const reload = async (host) => {
    const prompts = [];
    host.once('dialog', (dialog) => {
        prompts.push(dialog.type());
        dialog.accept();
    });
    await host.reload();
    await host.clock.runFor(100);
    const sent = await game(host).sent();
    return {join: sent.find((m) => m.action === 'join'), prompts};
};

test('a reload in the lobby keeps the players, also those who joined meanwhile', async ({browser}) => {
    const {host, server} = await startGame(await browser.newContext());
    await host.click('#pin'); // the browser asks before leaving only after the page was used
    expect(new URL(host.url()).searchParams.get('game'), 'the address hosts the picked game').toBe('g1');

    const {join, prompts} = await reload(host);
    expect(prompts, 'the browser asks before leaving a game').toEqual(['beforeunload']);
    expect(join).toMatchObject({role: 'host', gameId: 'g1', pin: '12345'});

    await server.receive({action: 'joinAck', game: GAME, pin: '12345', players: ['alice', 'bob', 'carol'], current: null});
    await expect(host.locator('#joinPanel')).toBeVisible();
    await expect(host.locator('#pin')).toHaveText('12345');
    await expect(host.locator('#players li span:first-child')).toHaveText(['alice', 'bob', 'carol']);
    await expect(host.locator('#joinStart')).toBeEnabled();
    expect(host.errors).toEqual([]);
});

test('a reload during a question goes on with its time and answers', async ({browser}) => {
    const {host, server} = await startGame(await browser.newContext());
    await host.click('#joinStart', {force: true});
    await server.receive({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 3000, number: 1});
    await host.clock.runFor(5000);

    const {join} = await reload(host);
    expect(join).toMatchObject({pin: '12345'});
    await server.receive({
        action: 'joinAck', game: GAME, pin: '12345', players: ['alice', 'bob'],
        current: {number: 1, open: true, elapsed: 8000, paused: false}
    });
    await expect(host.locator('#questionPanel')).toBeVisible();
    await expect(host.locator('#questionText')).toHaveText('Q1?');
    await expect(host.locator('.answerCountValue')).toHaveText('1');
    await expect(host.locator('.countdownValue')).toHaveText('12');
    await expect(host.locator('#hostControls')).toBeVisible();

    await server.receive({action: 'playerAnswer', nick: 'bob', answer: 'red', timeUsed: 9000, number: 1});
    await host.clock.runFor(2100); // everyone answered: closes after the grace time
    const end = (await server.sent()).find((m) => m.action === 'questEnd');
    expect(end).toMatchObject({correctAnswer: 'blue', results: {alice: {total: 925, place: 1}, bob: {total: 0, place: 2}}});
    expect(host.errors).toEqual([]);
});

test('a reload while paused stays paused', async ({browser}) => {
    const {host, server} = await startGame(await browser.newContext());
    await host.click('#joinStart', {force: true});
    await host.click('#pauseButton');
    await reload(host);
    await server.receive({
        action: 'joinAck', game: GAME, pin: '12345', players: ['alice', 'bob'],
        current: {number: 1, open: true, elapsed: 2000, paused: true}
    });
    await expect(host.locator('#pausedBanner')).toBeVisible();
    await host.clock.runFor(60000);
    await expect(host.locator('.countdownValue')).toHaveText('18');
    expect(host.errors).toEqual([]);
});

test('a reload after a question goes on with the scores, then the next question', async ({browser}) => {
    const {host, server} = await startGame(await browser.newContext());
    await host.click('#joinStart', {force: true});
    await server.receive({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 3000, number: 1});
    await host.clock.runFor(20500); // the answers are shown

    await reload(host);
    await server.receive({
        action: 'joinAck', game: GAME, pin: '12345', players: ['alice', 'bob'],
        current: {number: 1, open: false, elapsed: 20000, paused: false}
    });
    await expect(host.locator('#scoresPanel')).toBeVisible();
    await expect(host.locator('.scoresHeaderText')).toHaveText('Scoreboard');
    await host.clock.runFor(7100);
    await expect(host.locator('#questionText')).toHaveText('Q2?');
    expect((await server.sent()).find((m) => m.action === 'questBegin')).toMatchObject({number: 2});
    expect(host.errors).toEqual([]);
});

test('when the server lost the game, a reload starts a new one', async ({browser}) => {
    const {host, server} = await startGame(await browser.newContext());
    await reload(host);
    await server.receive({action: 'joinAck', game: GAME, pin: '54321'});
    await expect(host.locator('#pin')).toHaveText('54321');
    await expect(host.locator('#players li')).toHaveCount(0);

    // and the next reload goes on with that one
    const {join} = await reload(host);
    expect(join).toMatchObject({pin: '54321'});
});
