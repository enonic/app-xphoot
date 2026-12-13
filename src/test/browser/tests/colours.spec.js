const {test, expect} = require('@playwright/test');
const {openPage, expectAccessible} = require('../helpers');

const background = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const barColours = (page) => page.locator('meta[name="theme-color"]').evaluateAll((metas) => metas.map((m) => m.content));
const BLUE = 'rgb(81, 168, 250)';
const DARK = 'rgb(20, 32, 46)';

test('a player picks light or dark colours, or follows the phone', async ({browser}) => {
    const context = await browser.newContext({colorScheme: 'light'});
    const player = await openPage(context, '/player.html');
    await player.emulateMedia({colorScheme: 'light'}); // a phone in light mode, also in the dark test run
    const button = (name) => player.getByRole('group', {name: 'Colours'}).getByRole('button', {name});
    await expect(button('Auto')).toHaveAttribute('aria-pressed', 'true');
    expect(await background(player), 'Auto: as the phone is, light').toBe(BLUE);

    await button('Dark').click();
    await expect(button('Dark')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('Auto')).toHaveAttribute('aria-pressed', 'false');
    expect(await background(player)).toBe(DARK);
    expect(await barColours(player), 'the browser bar too').toEqual(['#14202e', '#14202e']);
    await expectAccessible(player, 'the join form in dark colours, picked');

    // kept on the phone: the next visit comes dark
    const [cookie] = (await context.cookies()).filter((c) => c.name === 'xphoot-colours');
    expect(cookie.value).toBe('dark');
    expect(cookie.expires * 1000, 'for as long as the browser keeps a cookie').toBeGreaterThan(Date.now() + 300 * 24 * 3600 * 1000);
    await player.reload();
    await expect(button('Dark')).toHaveAttribute('aria-pressed', 'true');
    expect(await background(player)).toBe(DARK);

    // Light on a phone in dark mode
    await player.emulateMedia({colorScheme: 'dark'});
    await button('Light').click();
    expect(await background(player)).toBe(BLUE);
    expect(await barColours(player)).toEqual(['#51a8fa', '#51a8fa']);
    await expectAccessible(player, 'the join form in light colours on a dark phone');

    // Auto again: as the phone is, and nothing kept
    await button('Auto').click();
    expect(await background(player)).toBe(DARK);
    expect(await barColours(player)).toEqual(['#51a8fa', '#14202e']);
    expect((await context.cookies()).filter((c) => c.name === 'xphoot-colours')).toEqual([]);
    await player.emulateMedia({colorScheme: 'light'});
    expect(await background(player)).toBe(BLUE);
    expect(player.errors).toEqual([]);
});
