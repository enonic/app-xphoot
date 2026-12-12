// Content Studio: a game's preview is the host screen with that game picked; results have a page.
const {test, expect} = require('@playwright/test');
const {openPage, game, expectAccessible} = require('../helpers');

/** The host page with a game picked for it, as the game's page or ?game= renders it. */
const pickGame = (page) => page.route('**/host.html', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace('&quot;games&quot;:', '&quot;selectedGame&quot;:&quot;g1&quot;,&quot;games&quot;:');
    await route.fulfill({response, body});
});

test('a picked game waits for Start', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const page = await context.newPage();
    await pickGame(page);
    const host = await openPage({newPage: async () => page}, '/host.html');
    const server = game(host);
    await expect(host.locator('#hostPin'), 'the host PIN comes first').toBeFocused();
    await expect(host.locator('#startSelected')).toBeVisible();
    await expect(host.locator('#games')).toHaveValue('g1');
    await host.waitForTimeout(100);
    expect(await server.sent(), 'nothing is started by just opening the page').toEqual([]);
    await expectAccessible(host, 'host with a picked game');

    await host.keyboard.type('Quiz42');
    await host.keyboard.press('Enter');
    expect(await server.last()).toEqual({action: 'join', role: 'host', gameId: 'g1', hostPin: 'Quiz42', hostKey: expect.any(String)});
    expect(host.errors).toEqual([]);
});

test('results page', async ({browser}) => {
    const page = await openPage(await browser.newContext({viewport: {width: 390, height: 760}}), '/result.html');
    await expect(page.locator('h1')).toBeVisible();
    await expectAccessible(page, 'results page');
    expect(page.errors).toEqual([]);
});
