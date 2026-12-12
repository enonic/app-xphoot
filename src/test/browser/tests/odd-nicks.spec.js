// Nicks are any text a player types: names of object properties must score like any other.
const {test, expect} = require('@playwright/test');
const {openPage, game, GAME} = require('../helpers');

test('players called "__proto__" and "constructor" are scored', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const host = await openPage(context, '/host.html', {clock: true});
    const server = game(host);
    await host.clock.runFor(100);

    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', game: GAME, pin: '12345'});
    for (const nick of ['__proto__', 'constructor', 'toString']) {
        await server.receive({action: 'playerJoined', nick});
    }
    await expect(host.locator('#joinPlayersTitle')).toHaveText('3 players joined');
    await host.click('#joinStart', {force: true});
    await host.clock.runFor(500);

    await server.receive({action: 'playerAnswer', nick: '__proto__', answer: 'blue', timeUsed: 3000, number: 1});
    await expect(host.locator('.answerCountValue')).toHaveText('1');
    await server.receive({action: 'playerAnswer', nick: 'constructor', answer: 'red', timeUsed: 3000, number: 1});
    await expect(host.locator('.answerCountValue')).toHaveText('2');
    // toString has not answered, so the question stays open until its time is up
    await host.clock.runFor(5000);
    expect((await server.last()).action).toBe('questBegin');
    await server.receive({action: 'playerAnswer', nick: 'toString', answer: 'blue', timeUsed: 5000, number: 1});
    await host.clock.runFor(2100);

    // as JSON text: handing objects over from the page drops a "__proto__" key
    const end = JSON.parse(await host.evaluate(() => JSON.stringify(window.__sent.at(-1))));
    expect(end.action).toBe('questEnd');
    expect(Object.keys(end.results)).toEqual(['__proto__', 'constructor', 'toString']);
    expect(Object.getOwnPropertyDescriptor(end.results, '__proto__').value).toEqual({points: 925, total: 925, place: 1});
    expect(end.results.constructor).toEqual({points: 0, total: 0, place: 3});
    expect(end.results.toString).toEqual({points: 875, total: 875, place: 2});

    await host.clock.runFor(6100 + 1100);
    await expect(host.locator('#scoresPlayers')).toContainText('__proto__');
    await expect(host.locator('#scoresPlayers')).toContainText('925');
    expect(host.errors).toEqual([]);
});
