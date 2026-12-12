// Players pick long names: the lobby shows each on one line, bigger the fewer the players, and keeps the list
// on the screen, or lets it scroll when even the smallest names do not fit.
const {test, expect} = require('@playwright/test');
const {openScreen, createGame} = require('../helpers');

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
