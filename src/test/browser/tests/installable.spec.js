const {test, expect, devices} = require('@playwright/test');
const {fakeWebSocket: mockWs, BASE} = require('../helpers');
const ok = (name, cond, detail) => expect.soft(!!cond, detail === undefined ? name : `${name} -> ${JSON.stringify(detail)}`).toBe(true);
test('installable app', async ({browser}) => {
  test.setTimeout(120000);
  const b = browser;
  const ctx = await b.newContext({viewport: {width: 390, height: 760}});
  await ctx.addInitScript(mockWs);
  const errors = [];
  for (const path of ['/', '/player.html', '/host.html']) {
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(path + ': ' + e.message));
    p.on('console', m => m.type() === 'error' && errors.push(path + ' console: ' + m.text()));
    await p.goto(BASE + path);
    await p.evaluate(() => navigator.serviceWorker.ready);
    const cdp = await ctx.newCDPSession(p);
    const inst = await cdp.send('Page.getInstallabilityErrors');
    ok(`${path}: installable`, inst.installabilityErrors.length === 0, inst.installabilityErrors);
    if (path === '/') {
      const m = await cdp.send('Page.getAppManifest');
      ok('manifest parsed without errors', m.errors.length === 0, m.errors);
      const parsed = m.parsed || JSON.parse(m.data);
      ok('manifest has name, standalone, icons', /xpHoot/.test(m.data) && /standalone/.test(m.data), m.data.slice(0, 80));
      const iconUrls = [...parsed.icons ?? JSON.parse(m.data).icons, ...JSON.parse(m.data).shortcuts.flatMap((s) => s.icons)]
        .map((icon) => new URL(icon.src ?? icon.url, BASE).href);
      for (const url of new Set(iconUrls)) {
        const response = await p.request.get(url);
        ok(`icon ${url} loads`, response.ok() && /^image\//.test(response.headers()['content-type']), response.status());
      }
    }
    await p.reload();
    ok(`${path}: page controlled by the service worker`, await p.evaluate(() => !!navigator.serviceWorker.controller));
    await p.close();
  }

  // Offline: branded page instead of the browser error; back online: reloads itself
  const p = await ctx.newPage();
  await p.goto(BASE + '/player.html');
  await p.evaluate(() => navigator.serviceWorker.ready);
  await ctx.setOffline(true);
  await p.goto(BASE + '/player.html?pin=12345').catch(() => {});
  ok('offline page shown', (await p.textContent('h1')) === "You're offline", await p.textContent('body'));
  await p.screenshot({path: test.info().outputPath('pwa-offline.png')});
  // Try again reloads: the page's script does it, which its policy allows
  const violations = [];
  p.on('console', (m) => /Content Security Policy/i.test(m.text()) && violations.push(m.text()));
  await p.evaluate(() => (window.__before = true));
  await p.click('button');
  // the new page, loaded: its script listens for the connection to come back only once it has run
  await expect.poll(() => p.evaluate(() => window.__before === undefined && document.readyState === 'complete').catch(() => false),
    {message: 'Try again reloads'}).toBe(true);
  ok('Try again keeps to the page policy', violations.length === 0, violations);
  await ctx.setOffline(false);
  // the page reloads itself: its title, once the new page is there
  await expect.poll(() => p.title().catch(() => ''), {message: 'back online: the player page comes back', timeout: 15000})
    .toBe('Join game – xpHoot');

  // Nothing is cached by the app itself
  ok('no Cache Storage used', (await p.evaluate(() => caches.keys())).length === 0);
  ok('no page errors', errors.length === 0, errors);
});
