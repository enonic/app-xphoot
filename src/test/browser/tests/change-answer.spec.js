const {test, expect, devices} = require('@playwright/test');
const {fakeWebSocket: mockWs, BASE, axeSource: axeSrc, openScreen, createGame, SCREEN} = require('../helpers');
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

  // BIG SCREEN: the server keeps each player's latest answer (see the XP tests); the screen counts players
  const p = await openScreen(b, {path: '/host.html/' + SCREEN});
  p.on('pageerror', e => errors.push('big screen: ' + e.message));
  const quiz = createGame(p, {quiz: {id: 'g1', name: 'Nerd quiz', questions: [{question: 'Q1?', red: 'A', blue: 'B', answer: 'blue'}]},
    nicks: ['alice', 'bob']});
  await quiz.start();
  quiz.wait(1000);
  await quiz.answer('alice', 'red');
  quiz.wait(9000);
  await quiz.answer('alice', 'blue'); // changed: half the time left
  ok('a changed answer counts once', await p.textContent('.answerCountValue') === '1', await p.textContent('.answerCountValue'));
  await quiz.answer('bob', 'blue');
  ok('two players answered', await p.textContent('.answerCountValue') === '2');
  await p.clock.runFor(1000);
  ok('grace period before closing', !(await p.evaluate(() => __sent)).some(m => m.action === 'tick'));
  quiz.wait(1000);
  await quiz.answer('bob', 'red'); // changed during grace
  await p.clock.runFor(1100);
  ok('question closes after grace', (await p.evaluate(() => __sent)).some(m => m.action === 'tick'));
  quiz.wait(1000);
  await quiz.next();
  const counts = await p.$$eval('#answerChart li', (bars) => bars.map((b) => b.className + ':' + b.querySelector('.barCount').textContent).join(' '));
  ok('chart counts the latest answers', /bar-red[^:]*:1/.test(counts) && /bar-blue[^:]*:1/.test(counts), counts);
  await quiz.next();
  await p.clock.runFor(1100); // the rows come in one by one
  const points = await p.locator('#scoresPlayers li').evaluateAll((items) => items.map((li) => li.querySelector('.scoreName').textContent
    + (li.querySelector('.gained')?.textContent ?? '')).join());
  ok('scored on the latest answer and its time', points === 'alice+750,bob+0', points);

  ok('no page errors', errors.length === 0, errors);
});
