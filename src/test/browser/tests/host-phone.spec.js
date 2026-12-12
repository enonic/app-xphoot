const {test, expect} = require('@playwright/test');
const {openScreen, createGame} = require('../helpers');

// The big screen page is made for a big screen, but it must still be usable on a phone
const smallest = (page, selector) => page.evaluate((selector) => {
    const fonts = [...document.querySelectorAll(selector)]
        .filter((el) => el.getClientRects().length && el.textContent.trim())
        .map((el) => parseFloat(getComputedStyle(el).fontSize));
    return fonts.length ? Math.min(...fonts) : 0;
}, selector);
const fitsTheWidth = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('the lobby and the question read well on a phone', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 844}});
    const host = await openScreen(context);
    const quiz = createGame(host);
    await quiz.join('alice', 'a nickname of twenty');
    await host.clock.runFor(1500);

    expect(await smallest(host, '#joinPinUrl span, #joinQr figcaption'), 'join details').toBeGreaterThanOrEqual(14);
    expect(await smallest(host, '#pin'), 'the PIN').toBeGreaterThanOrEqual(28);
    expect(await smallest(host, '#players li span:first-child, #joinPlayersTitle'), 'players').toBeGreaterThanOrEqual(18);
    expect(await fitsTheWidth(host)).toBe(true);

    await quiz.start();
    await host.clock.runFor(1500);
    await expect(host.locator('#questionText')).not.toBeEmpty();
    expect(await smallest(host, '#questionText'), 'the question').toBeGreaterThanOrEqual(22);
    expect(await smallest(host, '.answerText'), 'the answers').toBeGreaterThanOrEqual(20);
    const discs = await host.evaluate(() => ['#countdown', '.answerCount']
        .map((id) => document.querySelector(id).getBoundingClientRect())
        .map(({left, right}) => ({left, right})));
    for (const disc of discs) {
        expect(disc.left, 'the discs are on the screen').toBeGreaterThanOrEqual(0);
        expect(disc.right).toBeLessThanOrEqual(390);
    }
    expect(await fitsTheWidth(host)).toBe(true);
});
