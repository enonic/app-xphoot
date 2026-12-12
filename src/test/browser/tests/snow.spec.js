// Snow falls on the front page, the big screen and the phones with the Christmas theme only: the site config gives the page the christmas
// class (see the XP pages test).
const {test, expect} = require('@playwright/test');
const {openPage} = require('../helpers');

const snow = (page) => page.evaluate(() => ['::before', '::after'].map((pseudo) => {
    const style = getComputedStyle(document.body, pseudo);
    return style.content === 'none' ? 'none' : style.animationName;
}));

test('snow falls on the front page at Christmas only', async ({browser}) => {
    const page = await openPage(await browser.newContext(), '/');
    expect(await snow(page), 'no snow out of season').toEqual(['none', 'none']);
    await page.evaluate(() => document.body.classList.add('christmas'));
    expect(await snow(page), 'two layers of snow at Christmas').toEqual(['snowfall, snowsway', 'snowfall, snowsway']);
    expect(page.errors).toEqual([]);
});

test('the big screen: plain blue, with snow at Christmas', async ({browser}) => {
    const screen = await openPage(await browser.newContext(), '/host.html');
    const body = screen.locator('body');
    await expect(body, 'no colour cycling').toHaveCSS('animation-name', 'none');
    await expect(body).toHaveCSS('background-color', 'rgb(81, 168, 250)');
    expect(await snow(screen), 'no snow in the standard theme').toEqual(['none', 'none']);
    await screen.evaluate(() => document.body.classList.add('christmas'));
    expect(await snow(screen), 'snow at Christmas').toEqual(['snowfall, snowsway', 'snowfall, snowsway']);
    expect(screen.errors).toEqual([]);
});

test('snow falls on the phones at Christmas, behind the game', async ({browser}) => {
    const phone = await openPage(await browser.newContext({viewport: {width: 390, height: 760}}), '/player.html?pin=12345');
    expect(await snow(phone), 'no snow in the standard theme').toEqual(['none', 'none']);
    await phone.evaluate(() => document.body.classList.add('christmas'));
    expect(await snow(phone), 'snow at Christmas').toEqual(['snowfall, snowsway', 'snowfall, snowsway']);
    // behind the join form: the flakes take no taps
    await expect(phone.locator('body')).toHaveCSS('isolation', 'isolate');
    expect(await phone.evaluate(() => getComputedStyle(document.body, '::after').pointerEvents)).toBe('none');
    await phone.fill('#nick', 'alice');
    await expect(phone.locator('#nick')).toHaveValue('alice');
    expect(phone.errors).toEqual([]);
});

test('the snow stands still for those who want less motion', async ({browser}) => {
    const page = await openPage(await browser.newContext({reducedMotion: 'reduce'}), '/');
    await page.evaluate(() => document.body.classList.add('christmas'));
    expect(await snow(page)).toEqual(['none', 'none']);
});
