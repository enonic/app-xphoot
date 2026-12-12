// Preloads: scripts fetched once and early; question images fetched ahead of their question.
const {test, expect, devices} = require('@playwright/test');
const {fakeWebSocket: mockWs, BASE} = require('../helpers');
const ok = (name, cond, detail) => expect.soft(!!cond, detail === undefined ? name : `${name} -> ${JSON.stringify(detail)}`).toBe(true);

test('scripts and question images load early', async ({browser}) => {
  test.setTimeout(120000);
  const b = browser;
  const errors = [];

  for (const page of ['host', 'player']) {
    const p = await b.newPage();
    const js = [];
    p.on('request', r => { if (r.url().endsWith('.js')) js.push(new URL(r.url()).pathname); });
    p.on('console', m => { if (/preload/i.test(m.text())) errors.push(page + ': ' + m.text()); });
    await p.addInitScript(mockWs);
    await p.goto(`${BASE}/${page}.html`);
    await p.waitForLoadState('networkidle');
    const counts = js.reduce((c, u) => (c[u] = (c[u] || 0) + 1, c), {});
    ok(`${page}: each script fetched once`, Object.values(counts).every(n => n === 1), counts);
    ok(`${page}: common and pwa preloaded`, counts['/assets/js/xphoot-common.js'] === 1 && counts['/assets/js/xphoot-pwa.js'] === 1, counts);
    const preloadedFirst = js.indexOf('/assets/js/xphoot-common.js') < js.indexOf(`/assets/js/xphoot-${page}.js`) + 3;
    ok(`${page}: imports requested with the page script, not after it`, preloadedFirst, js);
    await p.close();
  }

  const m = await b.newPage({viewport: {width: 1280, height: 720}});
  m.on('pageerror', e => errors.push(e.message));
  await m.clock.install();
  await m.addInitScript(mockWs);
  const media = [];
  const heights = [];
  await m.route('**/media**', route => { { const q = new URL(route.request().url()).searchParams; media.push(q.get('imageId')); heights.push(q.get('height')); } route.fulfill({json: {url: '/sample/a500.jpg?' + media.length}}); });
  await m.goto(BASE + '/host.html');
  await m.clock.runFor(100);
  await m.fill('#hostPin', 'Quiz42');
  await m.selectOption('#games', 'g1');
  await m.evaluate(() => __ws.receive({action: 'joinAck', pin: '12345', game: {id: 'g1', name: 'x', questions: [
    {question: 'Q1?', red: 'A', blue: 'B', answer: 'red', image: 'img1'},
    {question: 'Q2?', red: 'A', blue: 'B', answer: 'red'},
    {question: 'Q3?', red: 'A', blue: 'B', answer: 'red', image: 'img3'}]}}));
  await m.waitForTimeout(100);
  ok('first image fetched while players join', media.join() === 'img1', media);
  await m.evaluate(() => __ws.receive({action: 'playerJoined', nick: 'alice'}));
  await m.click('#joinStart', {force: true});
  await m.waitForTimeout(100);
  ok('question 1 shows its image', await m.locator('#questionImage').isVisible());
  ok('image not fetched again', media.join() === 'img1', media);
  await m.clock.runFor(21000);
  await m.waitForTimeout(100);
  ok('no image for question 2, nothing fetched', media.join() === 'img1', media);
  await m.clock.runFor(6000 + 5000 + 2000 + 7000 + 100);
  ok('question 2 on screen', await m.textContent('#questionText') === 'Q2?');
  await m.clock.runFor(21000);
  await m.waitForTimeout(100);
  ok('question 3 image fetched during question 2 results', media.join() === 'img1,img3', media);
  ok('no page errors', errors.length === 0, errors);
  ok('images asked at the shown height in device pixels (32vh of 720 at 1x = 230)', heights.length > 0 && heights.every(h => h === '230'), heights);
});
