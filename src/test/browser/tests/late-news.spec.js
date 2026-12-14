// News that arrives late or not at all: a state sent before a newer one, a photo taken away, and an answer
// the server never confirmed.
const {test, expect} = require('@playwright/test');
const {openPage, game, createGame, openScreen} = require('../helpers');

test('the big screen drops a state that comes after a newer one', async ({browser}) => {
    const screen = await openScreen(await browser.newContext({viewport: {width: 1280, height: 800}}));
    const quiz = createGame(screen, {nicks: ['alice', 'bob']});
    await quiz.start();
    const beforeAnswer = JSON.stringify({action: 'state', pin: '12345', state: quiz.state()});
    quiz.wait(2000);
    await quiz.answer('alice', 'blue');
    await expect(screen.locator('.answerCountValue')).toHaveText('1');

    // the state from before the answer, sent at about the same time, comes last
    await screen.evaluate((json) => window.__ws.receive(JSON.parse(json)), beforeAnswer);
    await screen.clock.runFor(100);
    await expect(screen.locator('.answerCountValue'), 'the answer stays counted').toHaveText('1');
    await quiz.next();
    await screen.evaluate((json) => window.__ws.receive(JSON.parse(json)), beforeAnswer);
    await screen.clock.runFor(100);
    await expect(screen.locator('#answerChart'), 'a closed question does not open again').toBeVisible();
    expect(screen.errors).toEqual([]);
});

test('the big screen and the remote control drop the photo of a player who left', async ({browser}) => {
    const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
    const screen = await openScreen(await browser.newContext({viewport: {width: 1280, height: 800}}));
    const quiz = createGame(screen);
    await screen.evaluate((avatar) => window.__ws.receive({action: 'avatar', pin: '12345', nick: 'alice', avatar}), photo);
    await quiz.join('alice');
    await expect(screen.locator('#players li img.avatar')).toHaveAttribute('src', photo);
    await screen.evaluate(() => window.__ws.receive({action: 'avatar', pin: '12345', nick: 'alice', avatar: null}));
    await expect(screen.locator('#players li .avatar-initial'), 'the photo is gone').toHaveAttribute('data-initial', 'A');
    await quiz.join('bob');
    await expect(screen.locator('#players li img.avatar'), 'nobody else gets it either').toHaveCount(0);
    expect(screen.errors).toEqual([]);

    const phone = await openPage(await browser.newContext({viewport: {width: 390, height: 760}}), '/remote.html');
    const remote = game(phone);
    await phone.click('#controlTitle');
    await phone.fill('#gamePin', '12345');
    await phone.fill('#hostPin', 'Quiz42');
    await phone.click('#connectForm button[type=submit]');
    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz', screen: 'k3x9p2m7'});
    await remote.receive({action: 'avatar', pin: '12345', nick: 'alice', avatar: photo});
    await remote.receive({action: 'remoteState', pin: '12345', state: {phase: 'lobby', revision: 3, players: ['alice'], screens: 1}});
    await expect(phone.locator('#players li img.avatar')).toHaveAttribute('src', photo);
    await remote.receive({action: 'avatar', pin: '12345', nick: 'alice', avatar: null});
    await expect(phone.locator('#players li img.avatar')).toHaveClass(/avatar-none/);
    expect(phone.errors).toEqual([]);
});

test('the remote control drops a state that comes after a newer one', async ({browser}) => {
    const phone = await openPage(await browser.newContext({viewport: {width: 390, height: 760}}), '/remote.html');
    const remote = game(phone);
    await phone.click('#controlTitle');
    await phone.fill('#gamePin', '12345');
    await phone.fill('#hostPin', 'Quiz42');
    await phone.click('#connectForm button[type=submit]');
    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz', screen: 'k3x9p2m7'});
    const state = {phase: 'question', question: 1, questions: 2, players: ['alice', 'bob'], screens: 1, canNext: true, canPause: true};
    await remote.receive({action: 'remoteState', pin: '12345', state: {...state, revision: 5, answered: 1}});
    await expect(phone.locator('#status')).toContainText('1 of 2 answered');
    await remote.receive({action: 'remoteState', pin: '12345', state: {...state, revision: 4, answered: 0}});
    await expect(phone.locator('#status'), 'the older state is dropped').toContainText('1 of 2 answered');
    await remote.receive({action: 'remoteState', pin: '12345', state: {...state, revision: 6, answered: 2}});
    await expect(phone.locator('#status'), 'a newer one is shown').toContainText('2 of 2 answered');

    // another game, or the same one taken over again: counted from the start
    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz', screen: 'k3x9p2m7'});
    await remote.receive({action: 'remoteState', pin: '12345', state: {...state, revision: 2, answered: 0}});
    await expect(phone.locator('#status')).not.toContainText('of 2 answered');
    expect(phone.errors).toEqual([]);
});

/** A player in a game, on a question. */
const playerOnQuestion = async (browser) => {
    const player = await openPage(await browser.newContext({viewport: {width: 390, height: 760}}), '/player.html');
    await player.evaluate(() => {
        window.__noAnswerAck = true; // the confirmation gets lost
    });
    const server = game(player);
    await player.fill('#pin', '12345');
    await player.fill('#nick', 'alice');
    await player.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
    await server.receive({action: 'questBegin', number: 1, question: {question: 'Q', red: 'A', blue: 'B'}, time: 20000, elapsed: 0});
    await player.click('#answerBlue');
    return {player, server};
};

test('a phone sends an answer again until the server confirms it', async ({browser}) => {
    const {player, server} = await playerOnQuestion(browser);
    const answers = async () => (await server.sent()).filter((m) => m.action === 'playerAnswer');
    expect(await answers()).toHaveLength(1);

    // the connection drops before the confirmation came: the phone sends the answer again when it is back
    await server.drop();
    await expect.poll(async () => (await server.sent()).filter((m) => m.action === 'join').length).toBe(2);
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's2'});
    expect(await answers(), 'sent again').toHaveLength(2);
    await server.receive({action: 'answerAck', number: 1, answer: 'blue'});

    // confirmed: another reconnect sends nothing more
    await server.drop();
    await expect.poll(async () => (await server.sent()).filter((m) => m.action === 'join').length).toBe(3);
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's3'});
    expect(await answers(), 'not sent a third time').toHaveLength(2);
    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'blue', results: {alice: {points: 900, total: 900, place: 1, answer: 'blue'}}});
    await expect(player.locator('#correctAnswerPanel')).toBeVisible();
    expect(player.errors).toEqual([]);
});

test('the results say whether the server got the answer', async ({browser}) => {
    // not confirmed, but the server has it: it counts
    let {player, server} = await playerOnQuestion(browser);
    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'blue', results: {alice: {points: 900, total: 900, place: 1, answer: 'blue'}}});
    await expect(player.locator('#correctAnswerPanel')).toBeVisible();
    await expect(player.locator('#correctAnswerPanel .result-points')).toHaveText('+900 points');

    // the server does not have it: the phone does not pretend it was right
    ({player, server} = await playerOnQuestion(browser));
    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'blue', results: {alice: {points: 0, total: 0, place: 1, answer: null}}});
    await expect(player.locator('#missedPanel')).toBeVisible();

    // or a different one, e.g. from before the player changed it: that one is judged
    ({player, server} = await playerOnQuestion(browser));
    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'blue', results: {alice: {points: 0, total: 0, place: 1, answer: 'red'}}});
    await expect(player.locator('#wrongAnswerPanel')).toBeVisible();
    expect(player.errors).toEqual([]);
});
