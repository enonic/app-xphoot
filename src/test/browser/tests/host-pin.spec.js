// Host PIN on the master screen.
const {test, expect, devices} = require('@playwright/test');
const {fakeWebSocket: mockWs, BASE, axeSource: axeSrc} = require('../helpers');
const ok = (name, cond, detail) => expect.soft(!!cond, detail === undefined ? name : `${name} -> ${JSON.stringify(detail)}`).toBe(true);

test('host PIN', async ({browser}) => {
  test.setTimeout(120000);
  const b = browser;
  const errors = [];
  const open = async (required) => {
    const m = await b.newPage({viewport: {width: 1280, height: 720}, deviceScaleFactor: 2, reducedMotion: 'reduce'});
    m.on('pageerror', e => errors.push(e.message));
    await m.addInitScript(mockWs);
    if (required) {
      await m.route('**/host.html', async route => {
        const res = await route.fetch();
        const html = (await res.text()).replace('&quot;hostPinRequired&quot;:false', '&quot;hostPinRequired&quot;:true');
        route.fulfill({response: res, body: html});
      });
    }
    await m.goto(BASE + '/host.html');
    await m.waitForTimeout(100);
    return m;
  };

  const plain = await open(false);
  ok('no PIN field when the site has no host PIN', await plain.locator('#hostPinField').isHidden());

  const m = await open(true);
  ok('PIN field shown when the site has a host PIN', await m.locator('#hostPin').isVisible());
  ok('PIN field is labelled', await m.getByLabel('Host PIN').count() === 1);
  ok('PIN is masked', await m.getAttribute('#hostPin', 'type') === 'password');
  await m.screenshot({path: test.info().outputPath('host-pin.png')});

  await m.fill('#hostPin', 'guess');
  await m.press('#hostPin', 'Enter');
  ok('Enter moves on to the game list', await m.evaluate(() => document.activeElement.id) === 'games');
  await m.selectOption('#games', 'g1');
  const join = await m.evaluate(() => __sent.find(x => x.action === 'join'));
  ok('join carries the PIN', join && join.hostPin === 'guess', join);

  await m.evaluate(() => __ws.receive({action: 'joinAck', error: 'Wrong host PIN.', errorType: 'wrongHostPin'}));
  ok('wrong PIN is reported', await m.textContent('#selectError') === 'Wrong host PIN.');
  ok('focus back on the PIN', await m.evaluate(() => document.activeElement.id) === 'hostPin');
  ok('PIN marked invalid', await m.getAttribute('#hostPin', 'aria-invalid') === 'true');
  ok('game choice reset', await m.inputValue('#games') === '');
  await m.screenshot({path: test.info().outputPath('host-pin-wrong.png')});
  await m.addScriptTag({content: axeSrc});
  const axe = await m.evaluate(() => axe.run(document, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']}));
  ok('axe: no violations', axe.violations.length === 0, axe.violations.map(v => v.id + ': ' + v.nodes.map(n => n.target).join(' ')));

  await m.fill('#hostPin', 's3cret');
  ok('typing clears the invalid mark', !(await m.getAttribute('#hostPin', 'aria-invalid')));
  await m.evaluate(() => { __sent.length = 0; });
  await m.selectOption('#games', 'g1');
  ok('second try carries the new PIN', (await m.evaluate(() => __sent[0])).hostPin === 's3cret');
  await m.evaluate(() => __ws.receive({action: 'joinAck', pin: '12345', game: {id: 'g1', name: 'x', questions: [{question: 'Q', red: 'A', blue: 'B', answer: 'red'}]}}));
  ok('game hosted', await m.locator('#joinPanel').isVisible());

  await m.evaluate(() => { __sent.length = 0; __ws.drop(); });
  await m.waitForTimeout(2300);
  const rejoin = await m.evaluate(() => __sent.find(x => x.action === 'join'));
  ok('rejoin after a lost connection carries the PIN', rejoin && rejoin.hostPin === 's3cret' && rejoin.pin === '12345', rejoin);

  ok('no page errors', errors.length === 0, errors);
});
