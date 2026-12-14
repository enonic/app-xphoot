const {test, expect, devices} = require('@playwright/test');
const {fakeWebSocket: mockWs, BASE} = require('../helpers');
const ok = (name, cond, detail) => expect.soft(!!cond, detail === undefined ? name : `${name} -> ${JSON.stringify(detail)}`).toBe(true);
test('a phone that slept catches up', async ({browser}) => {
  test.setTimeout(120000);
  const b = browser;
  const errors = [];
  const q = await b.newPage({viewport: {width: 390, height: 760}});
  q.on('pageerror', e => errors.push(e.message));
  await q.clock.install();
  await q.addInitScript(mockWs);
  await q.goto(BASE + '/player.html?pin=12345');
  await q.clock.runFor(100);
  const rx = m => q.evaluate(m => __ws.receive(m), m);
  await q.fill('#nick', 'alice');
  await q.click('#sendJoin');
  await rx({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
  ok('waiting for the game', await q.locator('#readyPanel').isVisible());

  // Phone sleeps: the connection silently dies (no close event); the first question is asked meanwhile
  await q.evaluate(() => { __ws.dead = true; });
  await rx({action: 'questBegin', number: 1, question: {question: 'Q1?', red: 'A', blue: 'B'}});
  ok('question lost while asleep', await q.locator('#readyPanel').isVisible());

  // Screen on again
  await q.evaluate(() => { __sent.length = 0; document.dispatchEvent(new Event('visibilitychange')); });
  await q.clock.runFor(1600);
  ok('dead socket noticed and replaced within 1.6 s', await q.evaluate(() => __sockets.length) === 2, await q.evaluate(() => __sockets.length));
  await q.clock.runFor(100);
  const rejoin = await q.evaluate(() => __sent.find(m => m.action === 'join'));
  ok('rejoins as the same player', rejoin && rejoin.reconnectId === 's1' && rejoin.nick === 'alice', rejoin);
  ok('connection banner shown', /Reconnect/.test(await q.textContent('#connection')), await q.textContent('#connection'));

  await rx({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's2'});
  await rx({action: 'questBegin', number: 1, question: {question: 'Q1?', red: 'A', blue: 'B'}, elapsed: 8000});
  ok('missed question shown after waking', await q.locator('#questStartPanel').isVisible() && await q.textContent('#questionText') === 'Q1?');
  await q.clock.runFor(1000);
  await q.click('#answerBlue', {force: true});
  const answer = await q.evaluate(() => __sent.find(m => m.action === 'playerAnswer'));
  ok('answer time counts from the real question start', answer && answer.timeUsed >= 9000 && answer.number === 1, answer);

  await rx({action: 'questBegin', number: 1, question: {question: 'Q1?', red: 'A', blue: 'B'}, elapsed: 9500});
  ok('same question again does not reset the answer', await q.getAttribute('#answerBlue', 'aria-pressed') === 'true');
  await rx({action: 'questEnd', number: 1, correctAnswer: 'blue'});
  ok('result shown', await q.locator('#correctAnswerPanel').isVisible());
  await rx({action: 'questEnd', number: 1, correctAnswer: 'blue'});
  ok('duplicate result ignored', await q.locator('#correctAnswerPanel').isVisible());

  // Asleep through a whole question: told it was missed, not "Wrong!"
  await q.evaluate(() => { __ws.dead = true; });
  await q.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await q.clock.runFor(5200);
  await rx({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's3'});
  await rx({action: 'questEnd', number: 2, correctAnswer: 'red'});
  ok('missed question is not shown as wrong', await q.locator('#missedPanel').isVisible() && !(await q.locator('#wrongAnswerPanel').isVisible()));
  ok('focus on the missed heading', await q.evaluate(() => document.activeElement.id) === 'missedTitle');

  // Healthy connection: pings get answered, nothing is replaced
  const before = await q.evaluate(() => __sockets.length);
  for (let i = 0; i < 3; i++) {
    await q.clock.runFor(15000);
    await rx({action: 'pong'});
  }
  ok('live connection kept', await q.evaluate(() => __sockets.length) === before);

  ok('no page errors', errors.length === 0, errors);
});

test('a lost connection is back within moments', async ({browser}) => {
  const q = await browser.newPage({viewport: {width: 390, height: 760}});
  const errors = [];
  q.on('pageerror', e => errors.push(e.message));
  await q.clock.install();
  await q.addInitScript(mockWs);
  await q.addInitScript(() => {
    window.__visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => window.__visibility});
  });
  await q.goto(BASE + '/player.html?pin=12345');
  await q.clock.runFor(100);
  const sockets = () => q.evaluate(() => __sockets.length);
  const rx = m => q.evaluate(m => __ws.receive(m), m);
  await q.fill('#nick', 'alice');
  await q.click('#sendJoin');
  await rx({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});

  // Closed by the network: connects again at once, not after seconds
  await q.evaluate(() => __ws.drop());
  await q.clock.runFor(300);
  expect(await sockets(), 'reconnected within 300 ms').toBe(2);
  await q.clock.runFor(100);

  // Died silently while the player holds the phone: in a game the page pings every second, so it is
  // noticed in under 3.5 seconds
  await q.evaluate(() => { __ws.dead = true; });
  await q.clock.runFor(3500);
  expect(await sockets(), 'silent death noticed by the pings').toBe(3);
  await q.clock.runFor(100);

  // Locked for half a minute: the frozen socket is replaced on unlock, without waiting for a pong
  await q.evaluate(() => { __visibility = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); });
  await q.clock.runFor(30000);
  await q.evaluate(() => { __ws.dead = true; __visibility = 'visible'; document.dispatchEvent(new Event('visibilitychange')); });
  await q.clock.runFor(50);
  expect(await sockets(), 'replaced right after unlocking').toBe(4);
  const rejoin = await q.evaluate(() => __sent.filter(m => m.action === 'join').at(-1));
  expect(rejoin).toMatchObject({nick: 'alice', reconnectId: 's1'});

  // The game is over: back to a ping every 5 seconds, so a silent death takes longer to show
  await rx({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's2'});
  await rx({action: 'quizEnd', scores: {alice: 100}});
  await q.evaluate(() => { __ws.dead = true; });
  await q.clock.runFor(3500);
  expect(await sockets(), 'no hurry after the game').toBe(4);
  await q.clock.runFor(5000);
  expect(await sockets(), 'but still noticed').toBe(5);

  expect(errors).toEqual([]);
});
