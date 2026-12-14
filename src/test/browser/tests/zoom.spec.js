// Zoom: every page can be pinch-zoomed, for those who need bigger text, but a quick second tap on a
// control, e.g. an answer or Next, is a tap and not a zoom (touch-action: manipulation).
const {test, expect} = require('@playwright/test');
const {openPage} = require('../helpers');

const PAGES = ['/index.html', '/player.html', '/remote.html', '/host.html', '/result.html', '/game.html'];

test('every page can be zoomed', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    for (const path of PAGES) {
        const page = await openPage(context, path);
        const viewport = await page.locator('meta[name=viewport]').getAttribute('content');
        expect(viewport, `${path} lets people zoom`).not.toMatch(/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0*)?\b/);
        await page.close();
    }
});

test('a double tap on a control is no zoom', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const touchAction = (page, selector) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).touchAction);

    const remote = await openPage(context, '/remote.html');
    for (const selector of ['button[type=submit]', '#nextButton', '#pauseButton', '#goButton', '#leaveButton', '#screenLink', '#controlTitle']) {
        expect(await touchAction(remote, selector), `remote control: ${selector}`).toBe('manipulation');
    }

    const player = await openPage(context, '/player.html');
    for (const selector of ['.answer', '#colours']) {
        expect(await touchAction(player, selector), `player: ${selector}`).toBe('manipulation');
    }
});
