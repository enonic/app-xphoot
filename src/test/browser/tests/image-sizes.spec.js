// Images come with their width and height, so the page does not shift when they load (CLS).
const {test, expect} = require('@playwright/test');
const {openPage, openScreen, createGame, unsized, PIN, SCREEN} = require('../helpers');

for (const path of ['/', '/player.html', '/result.html', '/host.html']) { // the remote control's only images are photos: avatar.spec
    test(`images on ${path} have their size`, async ({browser}) => {
        const page = await openPage(await browser.newContext({viewport: {width: 1280, height: 800}}), path);
        await page.waitForLoadState('load');
        expect(await page.locator('img').count(), 'there are images').toBeGreaterThan(0);
        expect(await unsized(page)).toEqual([]);
    });
}

test('the lobby\'s QR code has its size', async ({browser}) => {
    const screen = await openScreen(await browser.newContext({viewport: {width: 1280, height: 800}}),
        {path: `/host.html/${SCREEN.toUpperCase()}?pin=${PIN}`});
    await createGame(screen).join('alice');
    await expect(screen.locator('#joinQr img')).toBeVisible();
    expect(await unsized(screen)).toEqual([]);
});
