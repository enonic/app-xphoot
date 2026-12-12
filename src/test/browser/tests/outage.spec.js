// Connection loss at awkward moments, for a big screen and a player.
const {test, expect, devices} = require('@playwright/test');
const {fakeWebSocket: mockWs, BASE, openScreen, createGame, SCREEN} = require('../helpers');
const ok = (name, cond, detail) => expect.soft(!!cond, detail === undefined ? name : `${name} -> ${JSON.stringify(detail)}`).toBe(true);

test('connection loss at awkward moments', async ({browser}) => {
  test.setTimeout(120000);
  const b = browser;
  const errors = [];

  // ---------- BIG SCREEN ----------
  const m = await openScreen(b, {path: '/host.html/' + SCREEN});
  m.on('pageerror', e => errors.push('big screen: ' + e.message));
  const sent = () => m.evaluate(() => __sent);
  const clear = () => m.evaluate(() => { __sent.length = 0; });
  const quiz = createGame(m, {nicks: ['alice', 'bob']});
  await quiz.start();
  quiz.wait(2000);
  await quiz.answer('alice', 'blue');
  ok('an answer counts', await m.textContent('.answerCountValue') === '1');

  // the connection drops right before the question closes: the server goes on without the screen
  await m.evaluate(() => __ws.drop());
  await clear();
  await m.clock.runFor(18000);
  ok('no ticks while offline', !(await sent()).some(x => x.action === 'tick'), await sent());
  await m.clock.runFor(3000);
  const rejoin = (await sent()).filter(x => x.action === 'join');
  ok('the big screen rejoins its game', rejoin.length === 1 && rejoin[0].screen === SCREEN, await sent());
  await m.evaluate(() => __ws.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz', gameId: 'g1'}));
  quiz.wait(19000);
  await quiz.next();
  await quiz.next();
  ok('and shows the game where it is now', await m.locator('#scoresPanel').isVisible() && await m.textContent('.scoresHeaderText') === 'Question Scores');

  // a slow image must not cover the answer chart
  const m2 = await openScreen(b, {path: '/host.html/' + SCREEN});
  m2.on('pageerror', e => errors.push('big screen 2: ' + e.message));
  let releaseImage;
  await m2.route('**/media**', async route => { await new Promise(r => releaseImage = r); route.fulfill({json: {url: '/sample/a500.jpg'}}); });
  const quiz2 = createGame(m2, {nicks: ['alice'],
    quiz: {id: 'g1', name: 'x', questions: [{question: 'Q1?', red: 'A', blue: 'B', answer: 'blue', image: 'img1'}]}});
  await quiz2.start();
  await quiz2.next();
  ok('chart shown', await m2.locator('#answerChart').isVisible());
  for (let i = 0; i < 20 && !releaseImage; i++) await m2.waitForTimeout(50);
  releaseImage?.();
  await m2.waitForTimeout(300);
  ok('a late image stays hidden', await m2.locator('#questionImage').isHidden());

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
