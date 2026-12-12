// Snow falls on the front page at Christmas only: the page has the christmas class through December
// (by server time; see the XP pages test).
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

test('the snow stands still for those who want less motion', async ({browser}) => {
    const page = await openPage(await browser.newContext({reducedMotion: 'reduce'}), '/');
    await page.evaluate(() => document.body.classList.add('christmas'));
    expect(await snow(page)).toEqual(['none', 'none']);
});
