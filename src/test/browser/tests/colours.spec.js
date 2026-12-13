const {test, expect} = require('@playwright/test');
const {openPage, expectAccessible} = require('../helpers');

const background = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const barColours = (page) => page.locator('meta[name="theme-color"]').evaluateAll((metas) => metas.map((m) => m.content));
const BLUE = 'rgb(81, 168, 250)';
const DARK = 'rgb(20, 32, 46)';

test('a player taps through the colours: as the phone is, light, dark', async ({browser}) => {
    const context = await browser.newContext({colorScheme: 'light'});
    const player = await openPage(context, '/player.html');
    await player.emulateMedia({colorScheme: 'light'}); // a phone in light mode, also in the dark test run
    const button = player.locator('#colours');
    await expect(button).toHaveAccessibleName('Colours: Auto');
    await expect(button.locator('.colours-auto'), 'its icon says which').toBeVisible();
    expect(await background(player), 'Auto: as the phone is, light').toBe(BLUE);

    await button.click();
    await expect(button).toHaveAccessibleName('Colours: Light');
    await expect(button.locator('.colours-light')).toBeVisible();
    await expect(button.locator('.colours-auto')).toBeHidden();
    expect(await background(player)).toBe(BLUE);

    await button.click();
    await expect(button).toHaveAccessibleName('Colours: Dark');
    await expect(button.locator('.colours-dark')).toBeVisible();
    expect(await background(player)).toBe(DARK);
    expect(await barColours(player), 'the browser bar too').toEqual(['#14202e', '#14202e']);
    await expectAccessible(player, 'the join form in dark colours, picked');

    // kept on the phone: the next visit comes dark
    const [cookie] = (await context.cookies()).filter((c) => c.name === 'xphoot-colours');
    expect(cookie.value).toBe('dark');
    expect(cookie.expires * 1000, 'for as long as the browser keeps a cookie').toBeGreaterThan(Date.now() + 300 * 24 * 3600 * 1000);
    await player.reload();
    await expect(button).toHaveAccessibleName('Colours: Dark');
    expect(await background(player)).toBe(DARK);

    // back to Auto: as the phone is, and nothing kept
    await button.click();
    await expect(button).toHaveAccessibleName('Colours: Auto');
    expect(await background(player)).toBe(BLUE);
    expect((await context.cookies()).filter((c) => c.name === 'xphoot-colours')).toEqual([]);
    await player.emulateMedia({colorScheme: 'dark'});
    expect(await background(player)).toBe(DARK);
    expect(await barColours(player)).toEqual(['#51a8fa', '#14202e']);

    // Light on a phone in dark mode
    await button.click();
    expect(await background(player)).toBe(BLUE);
    expect(await barColours(player)).toEqual(['#51a8fa', '#51a8fa']);
    await expectAccessible(player, 'the join form in light colours on a dark phone');
    expect(player.errors).toEqual([]);
});

test('the colours button is in Norwegian too', async ({browser}) => {
    const player = await openPage(await browser.newContext({locale: 'nb-NO'}), '/player.html');
    await expect(player.locator('#colours')).toHaveAccessibleName('Farger: Auto');
    await player.click('#colours');
    await expect(player.locator('#colours')).toHaveAccessibleName('Farger: Lyse');
});
