const {test, expect, devices} = require('@playwright/test');
const {fakeWebSocket: mockWs, BASE, axeSource: axeSrc} = require('../helpers');
const ok = (name, cond, detail) => expect.soft(!!cond, detail === undefined ? name : `${name} -> ${JSON.stringify(detail)}`).toBe(true);
test('changing an answer', async ({browser}) => {
  test.setTimeout(120000);
  const b = browser;
  const errors = [];

  // PLAYER
  const q = await b.newPage({viewport: {width: 390, height: 760}});
  q.on('pageerror', e => errors.push('player: ' + e.message));
  await q.clock.install();
  await q.addInitScript(mockWs);
  await q.goto(BASE + '/player.html');
  await q.clock.runFor(100);
  const rx = m => q.evaluate(m => __ws.receive(m), m);
  const answers = () => q.evaluate(() => __sent.filter(m => m.action === 'playerAnswer'));
  await rx({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
  await rx({action: 'questBegin', question: {question: 'Q?', red: 'A', blue: 'B', green: 'C'}});
  ok('change button hidden before answering', !(await q.locator('#changeAnswer').isVisible()));
  await q.clock.runFor(2000);
  await q.click('#answerRed', {force: true});
  ok('first answer sent', (await answers()).length === 1 && (await answers())[0].answer === 'red', await answers());
  ok('change button shown', await q.locator('#changeAnswer').isVisible());
  await q.click('#answerBlue', {force: true});
  ok('other answers locked until Change answer', (await answers()).length === 1, await answers());
  await q.screenshot({path: test.info().outputPath('c-answered.png')});

  await q.clock.runFor(3000);
  await q.click('#changeAnswer');
  ok('grid reopened, old answer still marked', await q.getAttribute('#answerRed', 'aria-pressed') === 'true'
     && await q.getAttribute('#answerBlue', 'aria-disabled') === null);
  ok('focus on current answer', await q.evaluate(() => document.activeElement.id) === 'answerRed');
  ok('status explains', /Pick a new answer/.test(await q.textContent('#answerStatus')), await q.textContent('#answerStatus'));
  await q.screenshot({path: test.info().outputPath('c-changing.png')});
  await q.evaluate(axeSrc);
  const axe = await q.evaluate(() => axe.run(document, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']}));
  ok('axe while changing', axe.violations.length === 0, axe.violations.map(v => v.id));

  await q.click('#answerRed', {force: true});
  ok('same answer kept: nothing resent', (await answers()).length === 1, await answers());
  ok('locked again', await q.getAttribute('#answerBlue', 'aria-disabled') === 'true');

  await q.clock.runFor(1000);
  await q.click('#changeAnswer');
  await q.click('#answerBlue', {force: true});
  const all = await answers();
  ok('changed answer sent with its own time', all.length === 2 && all[1].answer === 'blue' && all[1].timeUsed >= 6000, all);
  ok('new answer marked', await q.getAttribute('#answerBlue', 'aria-pressed') === 'true' && await q.getAttribute('#answerRed', 'aria-pressed') === null);
  await rx({action: 'questEnd', correctAnswer: 'blue'});
  ok('result follows the changed answer', await q.locator('#correctAnswerPanel').isVisible());
  await rx({action: 'questBegin', question: {question: 'Q2?', red: 'A', blue: 'B'}});
  ok('next question starts fresh', !(await q.locator('#changeAnswer').isVisible()) && await q.getAttribute('#answerBlue', 'aria-pressed') === null);

  // MASTER
  const p = await b.newPage({viewport: {width: 1280, height: 800}});
  p.on('pageerror', e => errors.push('master: ' + e.message));
  await p.clock.install();
  await p.addInitScript(mockWs);
  await p.goto(BASE + '/host.html');
  await p.clock.runFor(100);
  await p.fill('#hostPin', 'Quiz42');
  await p.selectOption('#games', 'g1');
  const game = {id: 'g1', name: 'Nerd quiz', questions: [{question: 'Q1?', red: 'A', blue: 'B', answer: 'blue'}]};
  const mx = m => p.evaluate(m => __ws.receive(m), m);
  const last = () => p.evaluate(() => __sent[__sent.length - 1]);
  await mx({action: 'joinAck', game, pin: '12345'});
  await mx({action: 'playerJoined', nick: 'alice'});
  await mx({action: 'playerJoined', nick: 'bob'});
  await p.click('#joinStart', {force: true});
  await mx({action: 'questBegin', question: (await last()).question});
  await mx({action: 'playerAnswer', nick: 'alice', answer: 'red', timeUsed: 1000});
  await mx({action: 'playerAnswer', nick: 'alice', answer: 'blue', timeUsed: 10000}); // changed: half the time left
  await mx({action: 'playerAnswer', nick: 'mallory', answer: 'blue', timeUsed: 0});
  await mx({action: 'playerAnswer', nick: 'bob', answer: 'yellow', timeUsed: 0});   // not an option here
  ok('a changed answer counts once', await p.textContent('.answerCountValue') === '1', await p.textContent('.answerCountValue'));
  await mx({action: 'playerAnswer', nick: 'bob', answer: 'blue', timeUsed: -5000});  // bogus time
  ok('two players answered', await p.textContent('.answerCountValue') === '2');
  await p.clock.runFor(1000);
  ok('grace period before closing', (await last()).action !== 'questEnd', await last());
  await mx({action: 'playerAnswer', nick: 'bob', answer: 'red', timeUsed: 19000});   // changed during grace
  await p.clock.runFor(2100);
  ok('question closed after grace', (await last()).action === 'questEnd', await last());
  await mx({action: 'questEnd'});
  await mx({action: 'playerAnswer', nick: 'bob', answer: 'blue', timeUsed: 19500}); // too late
  await p.clock.runFor(6100);
  await mx({action: 'quizEnd'});
  const end = await p.evaluate(() => __sent.find(m => m.action === 'quizEnd'));
  ok('scored on latest answer and its time; late answer ignored', end && end.scores.alice === 750 && !end.scores.bob, end);
  const counts = await p.$$eval('#answerChart li', (bars) => bars.map((b) => b.className + ':' + b.querySelector('.barCount').textContent).join(' '));
  ok('chart counts the latest answers', /bar-red[^:]*:1/.test(counts) && /bar-blue[^:]*:1/.test(counts), counts);

  ok('no page errors', errors.length === 0, errors);
});
