// Connection loss at awkward moments, for the master and the player.
const {test, expect, devices} = require('@playwright/test');
const {fakeWebSocket: mockWs, BASE} = require('../helpers');
const ok = (name, cond, detail) => expect.soft(!!cond, detail === undefined ? name : `${name} -> ${JSON.stringify(detail)}`).toBe(true);

test('connection loss at awkward moments', async ({browser}) => {
  test.setTimeout(120000);
  const b = browser;
  const errors = [];

  // ---------- MASTER ----------
  const m = await b.newPage({viewport: {width: 1280, height: 720}});
  m.on('pageerror', e => errors.push('master: ' + e.message));
  await m.clock.install();
  await m.addInitScript(mockWs);
  await m.goto(BASE + '/host.html');
  await m.clock.runFor(100);
  const rx = msg => m.evaluate(msg => __ws.receive(msg), msg);
  const sent = () => m.evaluate(() => __sent);
  const clear = () => m.evaluate(() => { __sent.length = 0; });

  await m.fill('#hostPin', 'Quiz42');
  await m.selectOption('#games', 'g1');
  await rx({action: 'joinAck', error: 'Game not found'});
  ok('a game that cannot start shows an error', await m.locator('#selectError').isVisible() && await m.locator('#selectPanel').isVisible(),
     await m.textContent('#selectError'));
  ok('the error is announced', await m.getAttribute('#selectError', 'role') === 'alert');

  await m.fill('#hostPin', 'Quiz42');
  await m.selectOption('#games', 'g1');
  ok('picking again clears the error', await m.locator('#selectError').isHidden());
  const game = {id: 'g1', name: 'Nerd quiz', questions: [
    {question: 'Q1?', red: 'A', blue: 'B', answer: 'blue'},
    {question: 'Q2?', red: 'A', blue: 'B', answer: 'red'}]};
  await rx({action: 'joinAck', game, pin: '12345'});
  await rx({action: 'playerJoined', nick: 'alice'});
  await rx({action: 'playerJoined', nick: 'bob'});
  await clear();
  await m.click('#joinStart', {force: true});
  ok('Go! works as a button', await m.locator('#questionPanel').isVisible());
  ok('question is shown without waiting for the server', (await sent()).some(x => x.action === 'questBegin' && x.number === 1));

  await rx({action: 'playerAnswer', nick: 'alice', answer: 'question', timeUsed: 1, number: 1});
  ok('a bogus answer key is ignored', await m.textContent('.answerCountValue') === '0');
  await rx({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 2000, number: 1});
  ok('a real answer counts', await m.textContent('.answerCountValue') === '1');

  // the connection drops right before the question closes
  await m.evaluate(() => __ws.drop());
  await clear();
  await m.clock.runFor(20000);
  ok('the game moves on while offline', await m.locator('#answerChart').isVisible());
  ok('only the rejoin goes out before the server has the master back', (await sent()).every(x => x.action === 'join'), await sent());
  await m.clock.runFor(6000);
  ok('scores shown while offline', await m.locator('#scoresPanel').isVisible());

  // reconnect
  await m.clock.runFor(3000);
  const rejoin = (await sent()).find(x => x.action === 'join');
  ok('master rejoins its game', rejoin && rejoin.pin === '12345' && rejoin.gameId === 'g1', await sent());
  ok('nothing else goes out before the game is rejoined', (await sent()).length === 1, await sent());
  await clear();
  await rx({action: 'joinAck', game, pin: '12345'});
  const flushed = (await sent()).map(x => x.action).join();
  ok('missed messages are sent in order once rejoined', flushed === 'questEnd,showScores', flushed);
  ok('flushed messages carry the pin', (await sent()).every(x => x.pin === '12345'));

  // the server lost the game (e.g. restart): a different pin comes back
  await m.evaluate(() => __ws.drop());
  await m.clock.runFor(2100);
  await rx({action: 'joinAck', game, pin: '99999'});
  ok('a lost game is reported', await m.locator('#gameLost').isVisible(), await m.textContent('#gameLost'));
  ok('the banner offers a reload', await m.locator('#gameLost button').isVisible());

  // a slow image must not cover the answer chart
  const m2 = await b.newPage({viewport: {width: 1280, height: 720}});
  m2.on('pageerror', e => errors.push('master2: ' + e.message));
  await m2.clock.install();
  await m2.addInitScript(mockWs);
  let releaseImage;
  await m2.route('**/media**', async route => { await new Promise(r => releaseImage = r); route.fulfill({json: {url: '/sample/a500.jpg'}}); });
  await m2.goto(BASE + '/host.html');
  await m2.clock.runFor(100);
  await m2.fill('#hostPin', 'Quiz42');
  await m2.selectOption('#games', 'g1');
  await m2.evaluate(g => __ws.receive({action: 'joinAck', game: g, pin: '12345'}),
    {id: 'g1', name: 'x', questions: [{question: 'Q1?', red: 'A', blue: 'B', answer: 'blue', image: 'img1'}]});
  await m2.evaluate(() => __ws.receive({action: 'playerJoined', nick: 'alice'}));
  await m2.click('#joinStart', {force: true});
  await m2.clock.runFor(21000);
  ok('chart shown', await m2.locator('#answerChart').isVisible());
  for (let i = 0; i < 20 && !releaseImage; i++) await m2.waitForTimeout(50);
  releaseImage?.();
  await m2.waitForTimeout(300);
  ok('a late image stays hidden', await m2.locator('#questionImage').isHidden());

  // after the quiz the master does not start a new game when it reconnects
  await m2.clock.runFor(6000 + 5000 + 3000);
  await m2.evaluate(() => { __sent.length = 0; __ws.drop(); });
  await m2.clock.runFor(3000);
  ok('no rejoin after the quiz', !(await m2.evaluate(() => __sent)).some(x => x.action === 'join'), await m2.evaluate(() => __sent));

  // ---------- PLAYER ----------
  const p = await b.newPage({viewport: {width: 390, height: 760}});
  p.on('pageerror', e => errors.push('player: ' + e.message));
  await p.clock.install();
  await p.addInitScript(mockWs);
  await p.goto(BASE + '/player.html?pin=12345');
  await p.clock.runFor(100);
  const prx = msg => p.evaluate(msg => __ws.receive(msg), msg);
  const psent = () => p.evaluate(() => __sent);

  await p.fill('#nick', 'alice');
  await p.click('#sendJoin');
  ok('joining…', await p.textContent('#sendJoin') === 'Joining…');
  await p.evaluate(() => __ws.drop());
  await p.clock.runFor(2100);
  ok('join can be tried again after a dropped connection', await p.isEnabled('#sendJoin') && await p.textContent('#sendJoin') === 'Join');
  await p.click('#sendJoin');
  await prx({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
  ok('joined', await p.locator('#readyPanel').isVisible());

  await prx({action: 'questBegin', number: 1, question: {question: 'Q1?', red: 'A', blue: 'B'}});
  await p.evaluate(() => { __ws.close(); __sent.length = 0; }); // dead, close event not yet seen
  await p.clock.runFor(1500);
  await p.click('#answerBlue');
  ok('answer picked while offline is shown', await p.getAttribute('#answerBlue', 'aria-pressed') === 'true');
  ok('nothing was sent', (await psent()).length === 0, await psent());
  await p.evaluate(() => __ws.drop());
  await p.clock.runFor(2100);
  const pj = (await psent()).find(x => x.action === 'join');
  ok('player rejoins', pj && pj.reconnectId === 's1', await psent());
  await p.evaluate(() => { __sent.length = 0; });
  await prx({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's2'});
  const resent = (await psent()).find(x => x.action === 'playerAnswer');
  ok('the answer is sent once back in the game', resent && resent.answer === 'blue' && resent.number === 1
     && resent.timeUsed >= 1500 && resent.timeUsed < 2000, await psent());
  await prx({action: 'questBegin', number: 1, question: {question: 'Q1?', red: 'A', blue: 'B'}, elapsed: 4000});
  ok('the answer stays chosen', await p.getAttribute('#answerBlue', 'aria-pressed') === 'true');
  await prx({action: 'questEnd', number: 1, correctAnswer: 'blue'});
  ok('result as normal', await p.locator('#correctAnswerPanel').isVisible());

  // offline answer and the question closes before it gets through
  await prx({action: 'questBegin', number: 2, question: {question: 'Q2?', red: 'A', blue: 'B'}});
  await p.evaluate(() => __ws.close());
  await p.click('#answerRed');
  await p.evaluate(() => __ws.drop());
  await p.clock.runFor(2100);
  await p.evaluate(() => { __sent.length = 0; });
  await prx({action: 'questEnd', number: 2, correctAnswer: 'red'});
  await prx({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's3'});
  ok('an answer that never got through is not called correct', await p.locator('#missedPanel').isVisible());
  ok('and it is not sent late', !(await psent()).some(x => x.action === 'playerAnswer'), await psent());

  ok('no page errors', errors.length === 0, errors);
});
