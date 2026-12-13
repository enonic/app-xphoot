// What the installed app does besides: a link to the app goes to the open window, a photo shared to the app
// becomes the player's photo, the phone vibrates for results, and the remote control shares the big screen link.
const {test, expect} = require('@playwright/test');
const {openPage, game, createGame, openScreen, BASE, PIN, SCREEN} = require('../helpers');

const QUESTION = {question: 'Q', red: 'A', blue: 'B'};

/** The browser's launch queue (Chrome and Edge, for an installed app), which the test hands links to. */
const launchQueue = () => {
    // Chromium has one of its own, which only an installed app is handed links in
    Object.defineProperty(window, 'launchQueue', {configurable: true, value: {setConsumer: (consumer) => (window.__launch = consumer)}});
};
const launch = (page, url) => page.evaluate((targetURL) => window.__launch({targetURL}), url);

const joined = async (page, nick = 'alice') => {
    const server = game(page);
    await page.fill('#nick', nick);
    await page.press('#nick', 'Enter');
    await server.receive({action: 'joinAck', pin: PIN, nick, sessionId: 's1'});
    await expect(page.locator('#readyPanel')).toBeVisible();
    return server;
};

test('a link to the open app: a player stays in its game, else the window goes to the link', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    await context.addInitScript(launchQueue);
    const player = await openPage(context, `/player.html?pin=${PIN}`);
    await launch(player, `${BASE}/player.html?pin=${PIN}`); // the launch that opened the page
    await joined(player);

    await launch(player, `${BASE}/player.html?pin=${PIN}`); // the QR code of the same game, scanned again
    await player.waitForTimeout(300);
    await expect(player.locator('#readyPanel'), 'still in the game').toBeVisible();
    expect(player.url()).toBe(`${BASE}/player.html?pin=${PIN}`);

    await launch(player, `${BASE}/player.html?pin=54321`); // another game
    await expect(player).toHaveURL(`${BASE}/player.html?pin=54321`);
    expect(player.errors).toEqual([]);
});

test('a link to the open app leaves a big screen on its game', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    await context.addInitScript(launchQueue);
    const screen = await openScreen(context);
    createGame(screen);
    await launch(screen, `${BASE}/player.html`);
    await screen.waitForTimeout(300);
    expect(new URL(screen.url()).pathname).toBe(`/host.html/${SCREEN}`);
});

test('a photo shared to the app goes through the service worker to the join form', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html');
    await player.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => player.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

    // what the phone's share sheet sends: the photo, posted to the manifest's share_target
    const landed = await player.evaluate(async () => {
        const canvas = new OffscreenCanvas(300, 200);
        const context = canvas.getContext('2d');
        context.fillStyle = '#0a0';
        context.fillRect(0, 0, 300, 200);
        const form = new FormData();
        form.append('photo', await canvas.convertToBlob({type: 'image/png'}), 'holiday.png');
        const response = await fetch('/player.html?share=photo', {method: 'POST', body: form});
        const kept = await (await caches.open('xphoot-share')).match('shared-photo');
        return {url: response.url, type: kept?.headers.get('Content-Type')};
    });
    expect(landed).toEqual({url: `${BASE}/player.html?share=ready`, type: 'image/png'});

    await player.goto('/player.html?share=ready');
    await expect(player.locator('#avatarPreview')).toBeVisible();
    await expect(player.locator('#avatarPreview')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
    await expect(player, 'the address is tidied up').toHaveURL(`${BASE}/player.html`);
    expect(await player.evaluate(async () => !!(await (await caches.open('xphoot-share')).match('shared-photo'))), 'taken once').toBe(false);
    expect(player.errors).toEqual([]);
});

test('the phone vibrates differently for an answer, right, wrong and winning', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    await context.addInitScript(() => {
        window.__buzz = [];
        navigator.vibrate = (pattern) => window.__buzz.push(pattern) > 0;
    });
    const player = await openPage(context, `/player.html?pin=${PIN}`);
    const server = await joined(player);
    const buzzes = () => player.evaluate(() => window.__buzz);

    await server.receive({action: 'questBegin', number: 1, question: QUESTION, time: 20000});
    await player.click('#answerRed');
    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'red', results: {alice: {points: 900, total: 900, place: 1}}});
    await server.receive({action: 'questBegin', number: 2, question: QUESTION, time: 20000});
    await player.click('#answerRed');
    await server.receive({action: 'questEnd', number: 2, correctAnswer: 'blue', results: {alice: {points: 0, total: 900, place: 1}}});
    await server.receive({action: 'quizEnd', scores: {alice: 900, bob: 100}});
    expect(await buzzes()).toEqual([30, [40, 60, 40], 30, 300, [60, 50, 60, 50, 60, 120, 250]]);
});

test('the remote control shares the big screen link, where the browser can share', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    await context.addInitScript(() => {
        navigator.canShare = (data) => !!data?.url;
        navigator.share = (data) => {
            window.__shared = data;
            return Promise.resolve();
        };
    });
    const phone = await openPage(context, '/remote.html');
    const remote = game(phone);
    await phone.selectOption('#quiz', 'g1');
    await phone.fill('#newHostPin', 'Quiz42');
    await phone.press('#newHostPin', 'Enter');
    const quiz = createGame(phone);
    await remote.receive({action: 'joinAck', pin: PIN, name: 'Nerd quiz', gameId: 'g1', screen: SCREEN, created: true});
    await remote.receive({action: 'remoteState', pin: PIN, state: quiz.remoteState()});

    await expect(phone.locator('#shareScreen')).toBeVisible();
    await expect(phone.locator('#shareScreen')).toHaveText('Share the big screen link');
    await phone.click('#shareScreen');
    expect(await phone.evaluate(() => window.__shared)).toEqual({title: 'xpHoot: Nerd quiz', url: `${BASE}/host.html/${SCREEN}`});
    expect(phone.errors).toEqual([]);
});
