// Content Studio: a game's preview is the host screen with that game picked; results have a page.
const {test, expect} = require('@playwright/test');
const {openPage, game, expectAccessible} = require('../helpers');

/** The host page with a game picked for it, as the game's page or ?game= renders it. */
const pickGame = (page, extra = '') => page.route('**/host.html', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace('&quot;hostPinRequired&quot;:false',
        `&quot;hostPinRequired&quot;:${extra ? 'true' : 'false'},&quot;selectedGame&quot;:&quot;g1&quot;`);
    await route.fulfill({response, body});
});

test('a picked game waits for Start', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const page = await context.newPage();
    await pickGame(page);
    const host = await openPage({newPage: async () => page}, '/host.html');
    const server = game(host);
    await expect(host.locator('#startSelected')).toBeFocused();
    await expect(host.locator('#games')).toHaveValue('g1');
    await host.waitForTimeout(100);
    expect(await server.sent(), 'nothing is started by just opening the page').toEqual([]);
    await expectAccessible(host, 'host with a picked game');

    await host.keyboard.press('Enter');
    expect(await server.last()).toEqual({action: 'join', role: 'host', gameId: 'g1', hostPin: '', hostKey: expect.any(String)});
    expect(host.errors).toEqual([]);
});

test('a picked game with a host PIN starts on Enter in the PIN field', async ({browser}) => {
    const page = await (await browser.newContext()).newPage();
    await pickGame(page, 'pin');
    const host = await openPage({newPage: async () => page}, '/host.html');
    const server = game(host);
    await expect(host.locator('#hostPin')).toBeFocused();
    await host.keyboard.type('1234');
    await host.keyboard.press('Enter');
    expect(await server.last()).toEqual({action: 'join', role: 'host', gameId: 'g1', hostPin: '1234', hostKey: expect.any(String)});
    await server.receive({action: 'joinAck', error: 'Wrong host PIN.', errorType: 'wrongHostPin'});
    await expect(host.locator('#games'), 'the game stays picked after a wrong PIN').toHaveValue('g1');
    expect(host.errors).toEqual([]);
});

test('results page', async ({browser}) => {
    const page = await openPage(await browser.newContext({viewport: {width: 390, height: 760}}), '/result.html');
    await expect(page.locator('h1')).toBeVisible();
    await expectAccessible(page, 'results page');
    expect(page.errors).toEqual([]);
});
