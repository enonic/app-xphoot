// The scoreboard shows how the standings changed: from the totals before the question to the new ones.
const {test, expect} = require('@playwright/test');
const {openPage, game, GAME} = require('../helpers');

const rows = (page) => page.locator('#scoresPlayers li').evaluateAll((items) => items.map((li) =>
    [...li.querySelectorAll('span:not(.visually-hidden)')].map((span) => span.textContent).join(' ')));

test('the scoreboard moves from the old standings to the new ones', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const host = await openPage(context, '/host.html', {clock: true});
    const server = game(host);
    await host.clock.runFor(100);

    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', game: GAME, pin: '12345'});
    for (const nick of ['alice', 'bob', 'carol']) {
        await server.receive({action: 'playerJoined', nick});
    }
    await host.click('#joinStart', {force: true});
    await host.clock.runFor(500);

    // Q1: alice 925, carol 875, bob 0
    await server.receive({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 3000, number: 1});
    await server.receive({action: 'playerAnswer', nick: 'carol', answer: 'blue', timeUsed: 5000, number: 1});
    await server.receive({action: 'playerAnswer', nick: 'bob', answer: 'red', timeUsed: 4000, number: 1});
    await host.clock.runFor(2100 + 6100 + 5000 + 2100 + 1500);
    await expect(host.locator('.scoresHeaderText')).toHaveText('Scoreboard');
    expect(await rows(host), 'no totals before: the standings just come in').toEqual(['alice 925', 'carol 875', 'bob 0']);
    await host.clock.runFor(3000);
    expect(await rows(host)).toEqual(['alice 925', 'carol 875', 'bob 0']);
    await expect(host.locator('.rankChange')).toHaveCount(0);

    // Q2: bob 975, carol 950, alice nothing; totals carol 1825, bob 975, alice 925
    await host.clock.runFor(2600);
    expect((await server.last())).toMatchObject({action: 'questBegin', number: 2});
    await server.receive({action: 'playerAnswer', nick: 'bob', answer: 'red', timeUsed: 1000, number: 2});
    await server.receive({action: 'playerAnswer', nick: 'carol', answer: 'red', timeUsed: 2000, number: 2});
    await server.receive({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 1500, number: 2});
    await host.clock.runFor(2100 + 6100 + 5000 + 2100 + 1500);
    await expect(host.locator('.scoresHeaderText')).toHaveText('Final Scoreboard');
    expect(await rows(host), 'first the standings before the question').toEqual(['alice 925', 'carol 875', 'bob 0']);
    await expect(host.locator('#scoresPlayers li.scoreWinner')).toHaveCount(0);

    await host.clock.runFor(1300); // the change starts; totals count up
    const halfway = await rows(host);
    expect(halfway.map((row) => row.split(' ')[0])).toEqual(['carol', 'bob', 'alice']);
    const carol = Number(halfway[0].split(' ').at(-1));
    expect(carol, 'carol counts up').toBeGreaterThan(875);
    expect(carol).toBeLessThan(1825);

    await host.clock.runFor(1500);
    expect(await rows(host)).toEqual(['carol ▲ 1 1825', 'bob ▲ 1 975', 'alice 925']);
    await expect(host.locator('#scoresPlayers li').first()).toHaveClass(/scoreWinner/);
    await expect(host.locator('#scoresPlayers li').nth(1).locator('.visually-hidden')).toHaveText('up 1 place');
    expect(host.errors).toEqual([]);
});

test('with reduced motion the new standings come at once', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}, reducedMotion: 'reduce'});
    const host = await openPage(context, '/host.html', {clock: true});
    const server = game(host);
    await host.clock.runFor(100);
    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', game: GAME, pin: '12345'});
    await server.receive({action: 'playerJoined', nick: 'alice'});
    await server.receive({action: 'playerJoined', nick: 'bob'});
    await host.click('#joinStart', {force: true});
    await host.clock.runFor(500);
    await server.receive({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 3000, number: 1});
    await server.receive({action: 'playerAnswer', nick: 'bob', answer: 'red', timeUsed: 3000, number: 1});
    await host.clock.runFor(2100 + 6100 + 5000 + 2100 + 7100 + 500);
    await server.receive({action: 'playerAnswer', nick: 'bob', answer: 'red', timeUsed: 1000, number: 2});
    await server.receive({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 1000, number: 2});
    await host.clock.runFor(2100 + 6100 + 5000 + 2100 + 1500);
    await expect(host.locator('.scoresHeaderText')).toHaveText('Final Scoreboard');
    expect(await rows(host)).toEqual(['bob 975', 'alice 925']);
    await host.clock.runFor(3000);
    await expect(host.locator('.rankChange')).toHaveCount(0);
    expect(host.errors).toEqual([]);
});

test('the scoreboard reads well on a phone', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 844}});
    const host = await openPage(context, '/host.html', {clock: true});
    const server = game(host);
    await host.clock.runFor(100);
    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', game: GAME, pin: '12345'});
    await server.receive({action: 'playerJoined', nick: 'alice'});
    await server.receive({action: 'playerJoined', nick: 'a nickname of twenty'});
    await host.click('#joinStart', {force: true});
    await host.clock.runFor(500);
    await server.receive({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 3000, number: 1});
    await host.clock.runFor(25000 + 6100 + 5000 + 2100 + 1500);
    await expect(host.locator('.scoresHeaderText')).toHaveText('Scoreboard');

    const sizes = await host.evaluate(() => ({
        title: parseFloat(getComputedStyle(document.querySelector('.scoresHeaderText')).fontSize),
        rows: [...document.querySelectorAll('#scoresPlayers li')].map((li) => {
            const box = li.getBoundingClientRect();
            return {font: parseFloat(getComputedStyle(li).fontSize), left: box.left, right: box.right};
        }),
        controls: document.querySelector('#hostControls').getBoundingClientRect().top
    }));
    expect(sizes.title).toBeGreaterThanOrEqual(32);
    expect(sizes.rows).toHaveLength(2);
    for (const row of sizes.rows) {
        expect(row.font, 'rows at least 20px').toBeGreaterThanOrEqual(20);
        expect(row.left, 'rows on the screen').toBeGreaterThanOrEqual(0);
        expect(row.right).toBeLessThanOrEqual(390);
    }
    expect(sizes.controls, 'the host buttons are at the bottom, off the rows').toBeGreaterThan(700);
});
