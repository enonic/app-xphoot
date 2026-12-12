// The remote control: the big screen shows no buttons while the host drives the game from a phone.
// The test passes messages between the two pages, as the game server does.
const {test, expect, devices} = require('@playwright/test');
const {openPage, game, GAME, expectAccessible} = require('../helpers');

test('a phone drives the game while the big screen shows no buttons', async ({browser}) => {
    const host = await openPage(await browser.newContext(), '/host.html', {clock: true});
    const server = game(host);
    await host.clock.runFor(100);
    await host.selectOption('#games', 'g1');
    const {hostKey} = (await server.sent()).find((m) => m.action === 'join');
    expect(hostKey, 'the host page makes a secret for its game').toMatch(/^[A-Za-z0-9_-]{22}$/);
    await server.receive({action: 'joinAck', game: GAME, pin: '12345'});
    await server.receive({action: 'playerJoined', nick: 'alice'});

    // the host opens the remote control link
    await host.click('#remoteButton');
    await expect(host.locator('#remoteDialog')).toBeVisible();
    const link = await host.locator('#remoteLink').getAttribute('href');
    expect(link).toBe(`http://localhost/remote.html#pin=12345&key=${hostKey}`);
    expect(await host.locator('#remoteQr').getAttribute('src')).toContain(`key=${hostKey}`);

    const phone = await openPage(await browser.newContext(devices['iPhone 13']), `/remote.html#pin=12345&key=${hostKey}`);
    const remote = game(phone);
    await expect.poll(() => remote.sent()).toContainEqual({action: 'join', role: 'remote', pin: '12345', hostKey, hostPin: ''});
    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz'});
    await expect(phone.locator('#gameName')).toHaveText('Nerd quiz');

    // the server tells the host; the host hides its buttons and says where the game is
    const relay = async () => {
        const sent = await server.sent();
        const state = sent.filter((m) => m.action === 'remoteState').pop();
        await host.evaluate(() => { window.__sent.length = 0; });
        if (state) {
            await remote.receive({action: 'remoteState', pin: '12345', state: state.state});
        }
    };
    await server.receive({action: 'remoteJoined', pin: '12345', remotes: 1});
    await expect(host.locator('#remoteDialog')).toBeHidden();
    await expect(host.locator('#remoteButton')).toBeHidden();
    await expect(host.locator('.removePlayer')).toBeHidden();
    await relay();
    await expect(phone.locator('#status')).toHaveText('Waiting for players');
    await expect(phone.locator('#players li span')).toHaveText(['alice']);
    await expect(phone.locator('#goButton')).toBeEnabled();
    await expectAccessible(phone, 'the remote control in the lobby');

    // Go! from the phone
    await phone.click('#goButton');
    expect(await remote.last()).toEqual({action: 'remote', pin: '12345', command: 'go'});
    await server.receive({action: 'remote', pin: '12345', command: 'go'});
    await expect(host.locator('#questionPanel')).toBeVisible();
    await expect(host.locator('#hostControls')).toBeHidden();
    await relay();
    await expect(phone.locator('#status')).toHaveText('Question 1 of 2');
    await expect(phone.locator('#goButton')).toBeHidden();
    await expect(phone.locator('#nextButton')).toBeEnabled();

    // pause, from the phone
    await phone.click('#pauseButton');
    await server.receive({action: 'remote', pin: '12345', command: 'pause'});
    await expect(host.locator('#pausedBanner')).toBeVisible();
    await relay();
    await expect(phone.locator('#pauseButton')).toHaveAttribute('aria-pressed', 'true');
    await expect(phone.locator('#pauseButton')).toHaveText('Resume');
    await expectAccessible(phone, 'the remote control during a question');

    // next, from the phone: resumes and closes the question
    await server.receive({action: 'remote', pin: '12345', command: 'next'});
    await expect(host.locator('#answerChart')).toBeVisible();
    await relay();
    await expect(phone.locator('#status')).toHaveText('Showing the answers');

    // the phone goes away: the buttons come back
    await server.receive({action: 'remoteLeft', pin: '12345', remotes: 0});
    await expect(host.locator('#hostControls')).toBeVisible();
    await expect(host.locator('#remoteButton')).toBeVisible();

    await remote.receive({action: 'remoteState', pin: '12345', state: {phase: 'over'}});
    await expect(phone.locator('#status')).toHaveText('The game is over');
    await expect(phone.locator('.controls')).toBeHidden();
    expect([...host.errors, ...phone.errors]).toEqual([]);
});

test('a remote control link that leads nowhere says so', async ({browser}) => {
    const phone = await openPage(await browser.newContext(), '/remote.html');
    await expect(phone.locator('#message')).toContainText('does not lead to a running game');
    expect(await game(phone).sent()).toEqual([]);

    const stale = await openPage(await browser.newContext(), '/remote.html#pin=12345&key=abcdefghijklmnopqrstuv');
    await expect.poll(() => game(stale).count()).toBe(1);
    await game(stale).receive({action: 'joinAck', error: 'Game not found', errorType: 'wrongPin'});
    await expect(stale.locator('#message')).toContainText('does not lead to a running game');
    await expect(stale.locator('#controlPanel')).toBeHidden();
});
