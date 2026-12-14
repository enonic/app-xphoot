// Do taps land where the answers are drawn, and do the answers stay put while the player answers?
const {test, expect, devices} = require('@playwright/test');
const {fakeWebSocket: mockWs, BASE} = require('../helpers');
const ok = (name, cond, detail) => expect.soft(!!cond, detail === undefined ? name : `${name} -> ${JSON.stringify(detail)}`).toBe(true);

const QUESTIONS = {
  2: {question: 'Is this a two answer question with a fairly long text that wraps over lines?', red: 'Yes', blue: 'No'},
  3: {question: 'Three?', red: 'One', blue: 'Two', green: 'Three'},
  4: {question: 'Which computer is this?', red: 'Amiga 500', blue: 'Atari ST', green: 'Commodore 64', yellow: 'ZX Spectrum'}
};

const rects = (p) => p.evaluate(() => [...document.querySelectorAll('.answer')].filter(b => !b.hidden).map(b => {
  const r = b.getBoundingClientRect(); return {id: b.id, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height)};
}));

// Probe a grid of points: the button hit there must be the one whose painted box contains the point
const probe = (p) => p.evaluate(() => {
  const buttons = [...document.querySelectorAll('.answer')].filter(b => !b.hidden);
  const wrong = [];
  let hits = 0;
  for (let y = 0; y < innerHeight; y += 6) {
    for (let x = 0; x < innerWidth; x += 6) {
      const painted = buttons.find(b => { const r = b.getBoundingClientRect(); return x >= r.left && x < r.right && y >= r.top && y < r.bottom; });
      const hit = document.elementFromPoint(x, y)?.closest('.answer') || null;
      if (painted || hit) hits++;
      // ignore the rounded corners (border-radius 12px) and sub-pixel edges of the tiles
      const near = buttons.some(b => {
        const r = b.getBoundingClientRect();
        const dx = Math.min(Math.abs(x - r.left), Math.abs(x - r.right)), dy = Math.min(Math.abs(y - r.top), Math.abs(y - r.bottom));
        const inside = x > r.left - 2 && x < r.right + 2 && y > r.top - 2 && y < r.bottom + 2;
        return inside && (dx < 2 || dy < 2 || (dx < 12 && dy < 12));
      });
      if (!near && (painted || null) !== hit) wrong.push({x, y, painted: painted?.id || null, hit: hit?.id || null});
    }
  }
  return {hits, wrong: wrong.slice(0, 5), wrongCount: wrong.length};
});

test('taps land on the answers that are drawn', async ({browser}) => {
  test.setTimeout(120000);
  const b = browser;
  for (const [label, opts] of [['iPhone 13', devices['iPhone 13']], ['iPhone 13 landscape', devices['iPhone 13 landscape']], ['small Android', {...devices['Galaxy S8']}]]) {
    const ctx = await b.newContext({...opts});
    const p = await ctx.newPage();
    await p.addInitScript(mockWs);
    await p.goto(BASE + '/player.html?pin=12345');
    await p.waitForTimeout(100);
    await p.fill('#nick', 'alice');
    await p.click('#sendJoin');
    await p.evaluate(() => __ws.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'}));
    let n = 0;
    for (const [count, question] of Object.entries(QUESTIONS)) {
      n++;
      await p.evaluate(([n, q]) => __ws.receive({action: 'questBegin', number: n, question: q}), [n, question]);
      await p.waitForTimeout(350);
      const before = await rects(p);
      const pr = await probe(p);
      ok(`${label}, ${count} answers: taps land on the answer drawn there`, pr.wrongCount === 0, pr);

      await p.tap('#answerRed');
      await p.waitForTimeout(350);
      const answered = await rects(p);
      ok(`${label}, ${count} answers: answers stay put after answering`, JSON.stringify(before) === JSON.stringify(answered), {before, answered});
      await p.tap('#changeAnswer');
      await p.waitForTimeout(350);
      const changing = await rects(p);
      ok(`${label}, ${count} answers: answers stay put after "Change answer"`, JSON.stringify(before) === JSON.stringify(changing), {before, changing});
      const pr2 = await probe(p);
      ok(`${label}, ${count} answers: taps still land right while changing`, pr2.wrongCount === 0, pr2);
      await p.tap('#answerBlue');
      await p.waitForTimeout(350);
      ok(`${label}, ${count} answers: answers stay put after the new answer`, JSON.stringify(before) === JSON.stringify(await rects(p)), await rects(p));
      await p.evaluate((n) => __ws.receive({action: 'questEnd', number: n, correctAnswer: 'red'}), n);
    }
    await ctx.close();
  }
});
