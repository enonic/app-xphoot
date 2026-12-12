// Content Studio: a quiz's preview is the remote control with that quiz picked; results have a page.
const {test, expect} = require('@playwright/test');
const {openPage, game, expectAccessible} = require('../helpers');

test('a picked quiz waits for Start', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const remote = await openPage(context, '/remote.html?game=g1');
    const server = game(remote);
    await expect(remote.locator('#quiz')).toHaveValue('g1');
    await expect(remote.locator('#newHostPin'), 'the host PIN comes next').toBeFocused();
    await remote.waitForTimeout(100);
    expect(await server.sent(), 'nothing is started by just opening the page').toEqual([]);
    await expectAccessible(remote, 'remote control with a picked quiz');

    await remote.keyboard.type('Quiz42');
    await remote.keyboard.press('Enter');
    expect(await server.last()).toEqual({action: 'join', role: 'control', gameId: 'g1', hostPin: 'Quiz42', screen: expect.stringMatching(/^[a-hjkmnp-z2-9]{8}$/)});
    expect(remote.errors).toEqual([]);
});

test('results page', async ({browser}) => {
    const page = await openPage(await browser.newContext({viewport: {width: 390, height: 760}}), '/result.html');
    await expect(page.locator('h1')).toBeVisible();
    await expectAccessible(page, 'results page');
    expect(page.errors).toEqual([]);
});
