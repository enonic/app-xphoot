// The phone shows how the game goes for its player, not for the leaders: how the place moved, the nearest
// rival, a streak, and at the end the right answers, the best streak and the margin.
const {test, expect} = require('@playwright/test');
const {openPage, game, expectAccessible} = require('../helpers');

const QUESTION = {question: 'Q', red: 'A', blue: 'B'};

/** One player's result as the server sends it, with the other's to make up the standings. */
const result = (alice, bob) => ({alice, bob});

test('after each question and at the end, the phone shows how its player is doing', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html');
    const server = game(player);
    await player.fill('#pin', '12345');
    await player.fill('#nick', 'alice');
    await player.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});

    const play = async (number, pick, correctAnswer, results) => {
        await server.receive({action: 'questBegin', number, question: QUESTION, time: 20000});
        await player.click(`#answer${pick}`);
        await server.receive({action: 'questEnd', number, correctAnswer, results});
        // then the big screen shows the scoreboard
        await server.receive({action: 'standing', number, results});
        await expect(player.locator('#standingPanel')).toBeVisible();
    };
    const stats = () => player.locator('#standingStats li');
    const title = player.locator('#standingTitle');

    // behind after the first question: how far
    await play(1, 'Red', 'red', result(
        {points: 600, total: 600, place: 2, previousPlace: null, right: 1, streak: 1, bestStreak: 1, ahead: {nick: 'bob', gap: 200}, behind: null},
        {points: 800, total: 800, place: 1, previousPlace: null, right: 1, streak: 1, bestStreak: 1, ahead: null, behind: {nick: 'alice', gap: 200}}));
    await expect(title).toHaveText('2nd place of 2');
    await expect(player.locator('#standingScore')).toHaveText('600 points');
    await expect(stats()).toHaveText(['200 points behind bob']);

    // into the lead, two right in a row
    await play(2, 'Red', 'red', result(
        {points: 950, total: 1550, place: 1, previousPlace: 2, right: 2, streak: 2, bestStreak: 2, ahead: null, behind: {nick: 'bob', gap: 150}},
        {points: 600, total: 1400, place: 2, previousPlace: 1, right: 2, streak: 2, bestStreak: 2, ahead: {nick: 'alice', gap: 150}, behind: null}));
    await expect(title).toHaveText('You took the lead!');
    await expect(stats()).toHaveText(['150 points ahead of bob', '2 right in a row']);
    await player.screenshot({path: test.info().outputPath('phone-took-lead.png')});
    await expectAccessible(player, 'a result with stats');

    // wrong: down again, the streak gone
    await play(3, 'Blue', 'red', result(
        {points: 0, total: 1550, place: 2, previousPlace: 1, right: 2, streak: 0, bestStreak: 2, ahead: {nick: 'bob', gap: 50}, behind: null},
        {points: 200, total: 1600, place: 1, previousPlace: 2, right: 3, streak: 3, bestStreak: 3, ahead: null, behind: {nick: 'alice', gap: 50}}));
    await expect(title).toHaveText('2nd place of 2');
    await expect(stats()).toHaveText(['Down 1 place', '50 points behind bob', '2 of 3 right']);
    await expect(stats().first()).toHaveClass('down');

    // the end: over the whole game
    await server.receive({action: 'quizEnd', pin: '12345', scores: {alice: 1550, bob: 1600}, questions: 3, results: result(
        {points: 0, total: 1550, place: 2, previousPlace: 1, right: 2, streak: 0, bestStreak: 2, ahead: {nick: 'bob', gap: 50}, behind: null},
        {points: 200, total: 1600, place: 1, previousPlace: 2, right: 3, streak: 3, bestStreak: 3, ahead: null, behind: {nick: 'alice', gap: 50}})});
    await expect(player.locator('#playerPos')).toHaveText('2nd place of 2');
    await expect(player.locator('#finalStats li')).toHaveText(['2 of 3 right', 'Best streak: 2 in a row', '50 points from 1st place']);
    await player.screenshot({path: test.info().outputPath('phone-final.png')});
    await expectAccessible(player, 'the end with stats');
    expect(player.errors).toEqual([]);
});

test('the winner sees the margin; odd stats from the server are left out', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html');
    const server = game(player);
    await player.fill('#pin', '12345');
    await player.fill('#nick', 'alice');
    await player.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
    await server.receive({action: 'questBegin', number: 1, question: QUESTION, time: 20000});
    await player.click('#answerRed');
    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'red', results: {
        alice: {points: 900, total: 900, place: 1, previousPlace: 'first', streak: -3, ahead: null, behind: {nick: '<b>x</b>', gap: 'lots'}}
    }});
    await expect(player.locator('#correctAnswerPanel .result-points')).toHaveText('+900 points');
    await server.receive({action: 'standing', number: 1, results: {
        alice: {points: 900, total: 900, place: 1, previousPlace: 'first', streak: -3, ahead: null, behind: {nick: '<b>x</b>', gap: 'lots'}}
    }});
    await expect(player.locator('#standingPanel')).toBeVisible();
    await expect(player.locator('#standingStats li'), 'nothing made of bad values').toHaveCount(0);

    await server.receive({action: 'quizEnd', pin: '12345', scores: {alice: 900, bob: 400}, questions: 1, results: {
        alice: {points: 900, total: 900, place: 1, previousPlace: null, right: 1, streak: 1, bestStreak: 1, ahead: null, behind: {nick: 'bob', gap: 500}}
    }});
    await expect(player.locator('#playerPos')).toHaveText('You won!');
    await expect(player.locator('#finalStats li')).toHaveText(['1 of 1 right', 'Won by 500 points']);
    expect(player.errors).toEqual([]);
});

test('a player alone in the game hears how many they have right', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html');
    const server = game(player);
    await player.fill('#pin', '12345');
    await player.fill('#nick', 'alice');
    await player.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
    for (const [number, pick, right] of [[1, 'Blue', 0], [2, 'Red', 1]]) {
        await server.receive({action: 'questBegin', number, question: QUESTION, time: 20000});
        await player.click(`#answer${pick}`);
        const results = {
            alice: {points: right * 900, total: right * 900, place: 1, previousPlace: number > 1 ? 1 : null, right, streak: right, bestStreak: right, ahead: null, behind: null}
        };
        await server.receive({action: 'questEnd', number, correctAnswer: 'red', results});
        await server.receive({action: 'standing', number, results});
    }
    await expect(player.locator('#standingTitle')).toHaveText('1st place of 1');
    await expect(player.locator('#standingScore')).toHaveText('900 points');
    await expect(player.locator('#standingStats li')).toHaveText(['1 of 2 right']);
    await expect(player.locator('#standingBoard li'), 'the board, as on the big screen').toHaveText(['1alice900']);
    await expect(player.locator('#standingBoard .me')).toHaveAttribute('aria-current', 'true');
    await server.receive({action: 'quizEnd', pin: '12345', scores: {alice: 900}, questions: 2,
        results: {alice: {points: 900, total: 900, place: 1, previousPlace: 1, right: 1, streak: 1, bestStreak: 1, ahead: null, behind: null}}});
    await expect(player.locator('#finalBoard li')).toHaveText(['1alice900']);
    expect(player.errors).toEqual([]);
});

test('the board on the phone: the leaders, a gap, and the player among the nearest rivals', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html');
    const server = game(player);
    await player.fill('#pin', '12345');
    await player.fill('#nick', 'alice');
    await player.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});

    // ten players; alice comes 7th
    const nicks = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'alice', 'p8', 'p9', 'p10'];
    const results = (order) => Object.fromEntries(order.map((nick, i) => [nick, {points: 0, total: 1000 - i * 100, place: i + 1}]));
    const rows = (list) => player.locator(`${list} li`).evaluateAll((items) => items.map((li) =>
        li.classList.contains('board-gap') ? '⋯' : `${li.className === 'me' ? '*' : ''}${[...li.children].map((span) => span.textContent).join(' ')}`));

    let number = 0;
    const question = async (order) => {
        number++;
        await server.receive({action: 'questBegin', number, question: QUESTION, time: 20000});
        await player.click('#answerRed');
        await server.receive({action: 'questEnd', number, correctAnswer: 'red', results: results(order)});
        await server.receive({action: 'standing', number, results: results(order)});
    };
    await question(nicks);
    expect(await rows('#standingBoard')).toEqual(['1 p1 1000', '2 p2 900', '3 p3 800', '⋯', '6 p6 500', '*7 alice 400', '8 p8 300']);
    await expect(player.locator('#standingBoard .me')).toHaveAttribute('aria-current', 'true');
    await player.screenshot({path: test.info().outputPath('phone-board.png')});
    await expectAccessible(player, 'a result with the board');

    // in the lead: the leaders are the rivals
    await question(['alice', ...nicks.filter((nick) => nick !== 'alice')]);
    expect(await rows('#standingBoard')).toEqual(['*1 alice 1000', '2 p1 900', '3 p2 800']);

    // 5th: one place between the leaders and the rivals is shown rather than a gap
    await question(['p1', 'p2', 'p3', 'p4', 'alice', 'p6', 'p8', 'p9', 'p10', 'p5']);
    expect(await rows('#standingBoard')).toEqual(['1 p1 1000', '2 p2 900', '3 p3 800', '4 p4 700', '*5 alice 600', '6 p6 500']);

    // the end: the same, from the final scores; equal scores share a place
    await server.receive({action: 'quizEnd', pin: '12345', questions: 3, scores: {p1: 900, p2: 900, p3: 700, p4: 650, p5: 600, p6: 500, alice: 450, p8: 400, p9: 0}});
    expect(await rows('#finalBoard')).toEqual(['1 p1 900', '1 p2 900', '3 p3 700', '⋯', '6 p6 500', '*7 alice 450', '8 p8 400']);
    await player.screenshot({path: test.info().outputPath('phone-final-board.png')});
    expect(player.errors).toEqual([]);
});
