// The remote control: the big screen shows no buttons while the host drives the game from a phone.
// The test passes messages between the two pages, as the game server does.
const {test, expect, devices} = require('@playwright/test');
const {openPage, game, GAME, expectAccessible, fakeWebSocket, BASE} = require('../helpers');

test('a phone drives the game while the big screen shows no buttons', async ({browser}) => {
    const host = await openPage(await browser.newContext(), '/host.html', {clock: true});
    const server = game(host);
    await host.clock.runFor(100);
    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', game: GAME, pin: '12345'});
    await server.receive({action: 'playerJoined', nick: 'alice'});

    // the host opens the remote control link
    await host.click('#remoteButton');
    await expect(host.locator('#remoteDialog')).toBeVisible();
    const link = await host.locator('#remoteLink').getAttribute('href');
    expect(link, 'the link has the game PIN, and no secret').toBe('http://localhost/remote.html#pin=12345');
    const qr = new URL(await host.locator('#remoteQr').getAttribute('src'), 'http://localhost');
    expect([...qr.searchParams.keys()].sort()).toEqual(['pin', 'remote', 'size']);

    const phone = await openPage(await browser.newContext(devices['iPhone 13']), '/remote.html#pin=12345');
    const remote = game(phone);
    await expect(phone.locator('#gamePin'), 'the game PIN comes from the link').toHaveValue('12345');
    await expect(phone.locator('#hostPin')).toBeFocused();
    await expect(phone.locator('#startForm'), 'the link is for controlling, not starting').toBeHidden();
    await expectAccessible(phone, 'the remote control asking for the host PIN');
    await phone.fill('#hostPin', 'quiz42');
    await phone.press('#hostPin', 'Enter');
    expect(await remote.last()).toEqual({action: 'join', role: 'remote', pin: '12345', hostPin: 'quiz42'});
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

test('the remote control asks for the game PIN and the host PIN', async ({browser}) => {
    const phone = await openPage(await browser.newContext(devices['iPhone 13']), '/remote.html');
    const remote = game(phone);
    await expect(phone.locator('#quiz'), 'starting a game comes first').toBeFocused();
    await phone.click('#connectForm button[type=submit]');
    await expect(phone.locator('#message')).toHaveText('Enter the game PIN: 5 digits.');
    await expect(phone.locator('#gamePin')).toHaveAttribute('aria-invalid', 'true');
    await phone.fill('#gamePin', '12345');
    await phone.click('#connectForm button[type=submit]');
    await expect(phone.locator('#message')).toHaveText('Enter the host PIN.');
    await expect(phone.locator('#hostPin')).toBeFocused();
    expect(await remote.sent(), 'nothing is sent before both are there').toEqual([]);

    await phone.fill('#hostPin', 'guess');
    await phone.click('#connectForm button[type=submit]');
    expect(await remote.last()).toEqual({action: 'join', role: 'remote', pin: '12345', hostPin: 'guess'});
    await remote.receive({action: 'joinAck', error: 'Wrong host PIN', errorType: 'wrongHostPin'});
    await expect(phone.locator('#message')).toHaveText('Wrong host PIN.');
    await expect(phone.locator('#hostPin')).toBeFocused();

    await remote.receive({action: 'joinAck', error: 'Too many wrong host PINs', errorType: 'locked'});
    await expect(phone.locator('#message')).toContainText('takes no more remote controls');
    await remote.receive({action: 'joinAck', error: 'Game not found', errorType: 'wrongPin'});
    await expect(phone.locator('#message')).toHaveText('No running game has that game PIN.');
    await expect(phone.locator('#controlPanel')).toBeHidden();
    await expectAccessible(phone, 'the remote control with an error');
    expect(phone.errors).toEqual([]);
});

test('a game starts on the remote control, which opens the big screen in a new tab', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const control = await openPage(context, '/remote.html');
    const remote = game(control);
    await expectAccessible(control, 'the remote control, to start a game');

    await control.click('#startForm button[type=submit]');
    await expect(control.locator('#message')).toHaveText('Pick a quiz.');
    await control.selectOption('#quiz', 'g1');
    await control.click('#startForm button[type=submit]');
    await expect(control.locator('#message')).toHaveText('Pick a host PIN for this game: 4 to 32 letters and digits.');
    await control.fill('#newHostPin', 'Quiz42');
    await control.press('#newHostPin', 'Enter');
    const start = await remote.last();
    expect(start).toEqual({
        action: 'join', role: 'control', gameId: 'g1', hostPin: 'Quiz42',
        hostKey: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/), screen: expect.stringMatching(/^[a-hjkmnp-z2-9]{8}$/)
    });

    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz', gameId: 'g1', created: true});
    await expect(control.locator('#status')).toBeHidden();
    const link = control.locator('#screenLink');
    await expect(link).toHaveAttribute('target', '_blank');
    const href = await link.getAttribute('href');
    expect(href, 'a short link: the host page and the screen code').toBe(`${BASE}/host.html/${start.screen}`);
    await expectAccessible(control, 'the remote control with the big screen link');

    // the big screen, in a new tab
    await context.addInitScript(fakeWebSocket);
    const [screen] = await Promise.all([context.waitForEvent('page'), link.click()]);
    screen.errors = [];
    screen.on('pageerror', (e) => screen.errors.push(e.message));
    await screen.waitForLoadState();
    await expect.poll(() => screen.evaluate(() => location.pathname), 'the code leaves the address on the big screen').toBe('/host.html');
    const server = game(screen);
    // the host key of the game of the code, as the host page got it from the server
    await expect.poll(() => server.sent()).toContainEqual({action: 'join', role: 'host', gameId: 'g1', pin: '12345', hostKey: 'screenkeyscreenkey1234'});
    await server.receive({action: 'joinAck', pin: '12345', game: GAME, players: ['alice'], current: null, remotes: 1});
    await expect(screen.locator('#joinPanel')).toBeVisible();
    await expect(screen.locator('#pin')).toHaveText('12345');
    await expect(screen.locator('#players li span:first-child')).toHaveText(['alice']);
    await expect(screen.locator('#remoteButton'), 'no buttons on the big screen').toBeHidden();
    const state = (await server.sent()).filter((m) => m.action === 'remoteState').pop();
    expect(state.state).toMatchObject({phase: 'lobby', players: ['alice']});

    // a reload of the remote control goes on controlling the game
    await control.reload();
    await expect.poll(() => remote.last()).toEqual({action: 'join', role: 'remote', pin: '12345', hostPin: 'Quiz42'});
    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz'});
    await expect(control.locator('#screenLink'), 'with the big screen link still there').toHaveAttribute('href', href);
    expect([...control.errors, ...screen.errors]).toEqual([]);
});

test('a big screen link to a game that is gone says so', async ({browser}) => {
    // the server knows no game by that code
    let screen = await openPage(await browser.newContext(), '/host.html/zzzzzzzz');
    await expect(screen.locator('#selectError')).toContainText('no longer leads to a game');
    await expect(screen.locator('#selectPanel')).toBeVisible();
    await expect.poll(() => screen.evaluate(() => location.pathname)).toBe('/host.html');

    // the game ended before the big screen joined it
    screen = await openPage(await browser.newContext(), '/host.html/Ab3dEf7h');
    const server = game(screen);
    await expect.poll(() => server.count()).toBe(1);
    await server.receive({action: 'joinAck', error: 'Pick a host PIN', errorType: 'wrongHostPin'});
    await expect(screen.locator('#selectError')).toContainText('no longer leads to a game');
    await expect(screen.locator('#selectPanel')).toBeVisible();
});

test('a link to the remote control shows the forms; Leave lets the game go', async ({browser}) => {
    const phone = await openPage(await browser.newContext(devices['iPhone 13']), '/remote.html');
    let remote = game(phone);
    await phone.fill('#gamePin', '12345');
    await phone.fill('#hostPin', 'Quiz42');
    await phone.click('#connectForm button[type=submit]');
    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz'});
    await expect(phone.locator('#controlPanel')).toBeVisible();

    // e.g. Host a game on the front page, in the same tab: no stuck in the old game
    await phone.goto('/index.html');
    await phone.goto('/remote.html');
    remote = game(phone);
    await expect(phone.locator('#startForm')).toBeVisible();
    await expect(phone.locator('#controlPanel')).toBeHidden();
    await expect.poll(() => remote.count()).toBe(0);

    // back in the game, where the big screen has gone away: then out of it with the button
    await phone.fill('#gamePin', '12345');
    await phone.fill('#hostPin', 'Quiz42');
    await phone.click('#connectForm button[type=submit]');
    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz', bigScreen: false});
    await expect(phone.locator('#status')).toHaveText('The big screen is not connected. The game goes on when it is back.');
    await expect(phone.locator('.controls'), 'no buttons that cannot work').toBeHidden();
    await remote.receive({action: 'remoteState', pin: '12345', state: {phase: 'lobby', players: []}});
    await expect(phone.locator('#leaveButton')).toHaveText('Leave this game');
    await remote.receive({action: 'remoteState', pin: '12345', state: {phase: 'over'}});
    await expect(phone.locator('#leaveButton')).toHaveText('Host another game');
    await expectAccessible(phone, 'the remote control when the game is over');
    await phone.click('#leaveButton');
    await expect(phone.locator('#startForm')).toBeVisible();
    await expect(phone.locator('#controlPanel')).toBeHidden();
    await phone.reload();
    await expect(phone.locator('#startForm'), 'and a reload does not go back to it').toBeVisible();
    await expect.poll(() => game(phone).count()).toBe(0);
    expect(phone.errors).toEqual([]);
});
