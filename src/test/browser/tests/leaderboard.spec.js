// After a question one board shows how the standings changed: first the totals before the question with
// the points each player got for it, then the same board moves to the new totals.
const {test, expect} = require('@playwright/test');
const {openScreen, createGame, boardRows: rows} = require('../helpers');

test('the scoreboard moves from the old standings to the new ones', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const screen = await openScreen(context);
    const quiz = createGame(screen, {nicks: ['alice', 'bob', 'carol']});
    await quiz.start();

    // Q1: alice 925, carol 875, bob 0
    quiz.wait(3000);
    await quiz.answer('alice', 'blue');
    quiz.wait(1000);
    await quiz.answer('bob', 'red');
    quiz.wait(1000);
    await quiz.answer('carol', 'blue');
    await quiz.next();
    await quiz.next(); // the question's points
    await screen.clock.runFor(1500);
    await expect(screen.locator('.scoresHeaderText')).toHaveText('Scoreboard');
    await expect.poll(() => rows(screen), 'the points for the question, on the totals before it').toEqual(['alice +925 0', 'bob +0 0', 'carol +875 0']);
    await quiz.next(); // the standings: the same board moves on, no new screen
    await screen.clock.runFor(2000);
    await expect(screen.locator('.scoresHeaderText')).toHaveText('Scoreboard');
    // the badges fade out in a Web Animation, which runs on real time, not on the page clock
    await expect.poll(() => rows(screen), 'the points went into the totals: no badges').toEqual(['alice 925', 'carol 875', 'bob 0']);
    await expect(screen.locator('.fadeOut'), 'nothing fades out in between').toHaveCount(0);
    await expect(screen.locator('.rankChange'), 'no places moved after the first question: there was no board').toHaveCount(0);

    // Q2: bob 975, carol 950, alice nothing; totals carol 1825, bob 975, alice 925
    await quiz.next();
    quiz.wait(1000);
    await quiz.answer('bob', 'red');
    quiz.wait(1000);
    await quiz.answer('carol', 'red');
    await quiz.answer('alice', 'blue');
    await quiz.next();
    await quiz.next(); // the last question's points: the final board from the start
    await screen.clock.runFor(1500);
    await expect(screen.locator('.scoresHeaderText')).toHaveText('Final Scoreboard');
    await expect.poll(() => rows(screen), 'first the standings before the question').toEqual(['alice +0 925', 'carol +950 875', 'bob +975 0']);
    await expect(screen.locator('#scoresPlayers li.scoreWinner')).toHaveCount(0);

    await quiz.next(); // over
    await screen.clock.runFor(400 + 600); // the change starts; totals count up
    const halfway = await rows(screen);
    expect(halfway.map((row) => row.split(' ')[0])).toEqual(['carol', 'bob', 'alice']);
    const carol = Number(halfway[0].split(' ').at(-1));
    expect(carol, 'carol counts up').toBeGreaterThan(875);
    expect(carol).toBeLessThan(1825);

    await screen.clock.runFor(1500);
    await expect.poll(() => rows(screen), 'the last question\'s points are gone: the final scoreboard is the totals')
        .toEqual(['🥇 carol ▲ 1 1825', '🥈 bob ▲ 1 975', '🥉 alice ▼ 2 925']);
    // the final standings: winner gold, second silver, third bronze
    const places = screen.locator('#scoresPlayers li');
    await expect(places.nth(0)).toHaveClass(/podium place1/);
    await expect(places.nth(0)).toHaveCSS('background-color', 'rgb(245, 197, 24)');
    await expect(places.nth(1)).toHaveCSS('background-color', 'rgb(201, 206, 214)');
    await expect(places.nth(2)).toHaveCSS('background-color', 'rgb(208, 138, 76)');
    await expect(places.nth(0).locator('.visually-hidden').first()).toHaveText('1st place,');
    await expect(screen.locator('#scoresPlayers li.scoreWinner')).toHaveCount(0);
    await expect(screen.locator('#scoresPlayers li').nth(1).locator('.visually-hidden').nth(1)).toHaveText('up 1 place');
    await expect(screen.locator('#scoresPlayers li').nth(2).locator('.visually-hidden').nth(1)).toHaveText('down 2 places');
    // up in green, down in red
    await expect(screen.locator('.rankChange.up').first()).toHaveCSS('color', 'rgb(46, 125, 50)');
    await expect(screen.locator('.rankChange.down')).toHaveCSS('color', 'rgb(178, 34, 34)');
    expect(screen.errors).toEqual([]);
});

test('with reduced motion the new standings come at once', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}, reducedMotion: 'reduce'});
    const screen = await openScreen(context);
    const quiz = createGame(screen, {nicks: ['alice', 'bob']});
    await quiz.start();
    quiz.wait(3000);
    await quiz.answer('alice', 'blue');
    await quiz.answer('bob', 'red');
    for (let i = 0; i < 4; i++) {
        await quiz.next();
    }
    quiz.wait(1000);
    await quiz.answer('bob', 'red');
    await quiz.answer('alice', 'blue');
    for (let i = 0; i < 3; i++) {
        await quiz.next();
    }
    await screen.clock.runFor(2100 + 1500);
    await expect(screen.locator('.scoresHeaderText')).toHaveText('Final Scoreboard');
    await expect.poll(() => rows(screen)).toEqual(['🥇 bob 975', '🥈 alice 925']);
    await screen.clock.runFor(3000);
    await expect(screen.locator('.rankChange')).toHaveCount(0);
    expect(screen.errors).toEqual([]);
});

test('the scoreboard reads well on a phone', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 844}});
    const screen = await openScreen(context);
    const quiz = createGame(screen, {nicks: ['alice', 'a nickname of twenty']});
    await quiz.start();
    quiz.wait(3000);
    await quiz.answer('alice', 'blue');
    for (let i = 0; i < 3; i++) {
        await quiz.next();
    }
    await screen.clock.runFor(2100 + 1500);
    await expect(screen.locator('.scoresHeaderText')).toHaveText('Scoreboard');

    const sizes = await screen.evaluate(() => ({
        title: parseFloat(getComputedStyle(document.querySelector('.scoresHeaderText')).fontSize),
        rows: [...document.querySelectorAll('#scoresPlayers li')].map((li) => {
            const box = li.getBoundingClientRect();
            return {font: parseFloat(getComputedStyle(li).fontSize), left: box.left, right: box.right};
        })
    }));
    expect(sizes.title).toBeGreaterThanOrEqual(32);
    expect(sizes.rows).toHaveLength(2);
    for (const row of sizes.rows) {
        expect(row.font, 'rows at least 20px').toBeGreaterThanOrEqual(20);
        expect(row.left, 'rows on the screen').toBeGreaterThanOrEqual(0);
        expect(row.right).toBeLessThanOrEqual(390);
    }
});
