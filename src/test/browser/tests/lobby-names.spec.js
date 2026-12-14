// Players pick long names: the lobby shows each on one line, bigger the fewer the players, and keeps the list
// on the screen, or lets it scroll when even the smallest names do not fit.
const {test, expect} = require('@playwright/test');
const {openScreen, createGame, PIN, SCREEN} = require('../helpers');

const NAMES = ['sergey', 'Alexandra the Great', 'mo', 'QuizMaster3000', 'Kristoffer', 'anne-marie', 'Bjørn', 'xXx_sniper_xXx'];
const names = (n) => Array.from({length: n}, (_, i) => (i < NAMES.length ? NAMES[i] : `${NAMES[i % NAMES.length]}${i}`));

const measure = (page) => page.evaluate(() => {
    const list = document.querySelector('#players');
    const spans = [...list.querySelectorAll('li > span')];
    return {
        font: parseFloat(getComputedStyle(list).fontSize),
        bottom: list.getBoundingClientRect().bottom,
        // a name on one line, and not cut short
        whole: spans.every((span) => span.getClientRects().length === 1 && span.scrollWidth <= span.clientWidth + 1)
    };
});

for (const [width, height] of [[1280, 720], [700, 434]]) {
    test(`lobby names at ${width}×${height}: whole, smaller as more join, on the screen`, async ({browser}) => {
        const screen = await openScreen(await browser.newContext({viewport: {width, height}}));
        const quiz = createGame(screen);
        let previous = Infinity;
        for (const count of [3, 12, 40]) {
            await quiz.join(...names(count).slice(quiz.game.nicks.length));
            await expect(screen.locator('#players li')).toHaveCount(count);
            const {font, bottom, whole} = await measure(screen);
            expect(whole, `${count} players: every name whole`).toBe(true);
            if (bottom > height) {
                // more than fit even in the smallest size: the lobby scrolls to the last player
                expect(font, `${count} players: only once the names are as small as they get`).toBe(12);
                const last = screen.locator('#players li').last();
                await last.scrollIntoViewIfNeeded();
                await expect(last).toBeInViewport();
            }
            expect(font, `${count} players: no bigger than with fewer`).toBeLessThanOrEqual(previous);
            previous = font;
        }
        expect(previous, 'still readable').toBeGreaterThanOrEqual(width > 1000 ? 14 : 12);
        expect(screen.errors).toEqual([]);
    });
}

for (const [width, height] of [[1920, 1080], [1280, 720], [700, 434]]) {
    test(`lobby QR code at ${width}×${height}: as tall as the band at the top`, async ({browser}) => {
        const screen = await openScreen(await browser.newContext({viewport: {width, height}}));
        const quiz = createGame(screen);
        await quiz.join('sergey', 'Alexandra the Great');
        await expect(screen.locator('#joinQr img')).toBeVisible();
        const band = await screen.locator('#joinPin').boundingBox();
        const code = await screen.locator('#joinQr img').boundingBox();
        expect(code.height, 'the code takes the band\'s height, but for a thin edge').toBeGreaterThan(band.height * 0.9);
        expect(code.y).toBeGreaterThanOrEqual(band.y);
        expect(code.y + code.height).toBeLessThanOrEqual(band.y + band.height);
        expect(code.x + code.width, 'on the screen').toBeLessThanOrEqual(width);
        expect(screen.errors).toEqual([]);
    });
}

for (const [width, height] of [[1280, 720], [400, 800]]) {
    test(`lobby QR code at ${width}×${height}: its room is kept while it loads`, async ({browser}) => {
        const context = await browser.newContext({viewport: {width, height}});
        let release;
        const held = new Promise((resolve) => (release = resolve));
        await context.route('**/qrcode*', async (route) => {
            await held;
            await route.continue();
        });
        const screen = await openScreen(context);
        const quiz = createGame(screen);
        await quiz.join('sergey');
        await expect(screen.locator('#joinPanel')).toBeVisible();
        const text = screen.locator('#joinText');
        const before = await text.boundingBox();
        await expect(screen.locator('#joinQr img')).toBeHidden();
        release();
        await expect(screen.locator('#joinQr img')).toBeVisible();
        expect(await text.boundingBox(), 'the address and the PIN stay where they were').toEqual(before);
        expect(screen.errors).toEqual([]);
    });
}

test('a big screen link to a game in its lobby comes with the QR code', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 720}});
    const requests = [];
    context.on('request', (request) => request.url().includes('/qrcode') && requests.push(request.url()));
    const screen = await openScreen(context, {path: `/host.html/${SCREEN.toUpperCase()}?pin=${PIN}`});
    expect(requests.length, 'asked for with the page, before the game is there').toBe(1);
    const img = screen.locator('#joinQr img');
    await expect(img).toHaveAttribute('fetchpriority', 'high');
    await expect(img).toHaveAttribute('loading', 'eager');
    const quiz = createGame(screen);
    await quiz.join('sergey');
    await expect(img).toBeVisible();
    expect(requests, 'and not again once the game is there').toHaveLength(1);
    expect(screen.errors).toEqual([]);
});
