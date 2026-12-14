// A phone reloaded during a question gets its answer back from the server: still picked while the question
// is open, and judged by it once the question is over.
const {test, expect} = require('@playwright/test');
const {openPage, game} = require('../helpers');

const QUESTION = {question: 'Q', red: 'A', blue: 'B'};

const joined = async (context) => {
    const player = await openPage(context, '/player.html?pin=12345');
    const server = game(player);
    await player.fill('#nick', 'alice');
    await player.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
    await server.receive({action: 'questBegin', number: 1, question: QUESTION, time: 20000});
    await player.click('#answerBlue');
    return {player, server};
};

/** Reloads the phone, which rejoins with the session it had; the server gives it the next one. */
const reload = async (player, server, from = 1) => {
    await player.reload();
    await expect.poll(async () => (await server.last())?.reconnectId).toBe(`s${from}`);
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: `s${from + 1}`});
};

test('after a reload during the question, the answer given is still picked', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const {player, server} = await joined(context);
    await reload(player, server);
    await server.receive({action: 'questBegin', number: 1, question: QUESTION, time: 20000, elapsed: 3000, answer: 'blue'});
    await expect(player.locator('#answerBlue')).toHaveAttribute('aria-pressed', 'true');
    await expect(player.locator('#answerRed')).not.toHaveAttribute('aria-pressed');
    await expect(player.locator('#answerStatus')).toContainText('You answered Square: B.');
    await expect(player.locator('#changeAnswer')).toBeVisible();

    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'blue', results: {alice: {points: 900, total: 900, place: 1}}});
    await expect(player.locator('#correctAnswerPanel')).toBeVisible();
    await expect(player.locator('#correctAnswerPanel .result-points')).toHaveText('+900 points');
    expect(player.errors).toEqual([]);
});

test('after a reload once the question is over, the result is by the answer given', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const {player, server} = await joined(context);
    await reload(player, server);
    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'blue', answer: 'blue', results: {alice: {points: 900, total: 900, place: 1}}});
    await expect(player.locator('#correctAnswerPanel'), 'not Wrong, nor missed').toBeVisible();

    // no answer from the server: the phone did not get one in, so the question was missed
    await server.receive({action: 'questBegin', number: 2, question: QUESTION, time: 20000});
    await reload(player, server, 2);
    await server.receive({action: 'questEnd', number: 2, correctAnswer: 'red', results: {alice: {points: 0, total: 900, place: 1}}});
    await expect(player.locator('#missedPanel')).toBeVisible();
    expect(player.errors).toEqual([]);
});
