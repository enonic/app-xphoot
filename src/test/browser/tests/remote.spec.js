// The remote control: the one place a game is driven from. It starts the game, gives the big screen link
// and code, and sends the commands; the server runs the game (see the XP tests).
const {test, expect, devices} = require('@playwright/test');
const {openPage, game, createGame, expectAccessible, fakeWebSocket, BASE, PIN, SCREEN} = require('../helpers');

/** The server's answer to a started game, and where it is. */
const started = async (remote, quiz) => {
    await remote.receive({action: 'joinAck', pin: PIN, name: 'Nerd quiz', gameId: 'g1', screen: SCREEN, created: true});
    await remote.receive({action: 'remoteState', pin: PIN, state: quiz.remoteState()});
};

test('a game starts on the remote control, which drives it to the end', async ({browser}) => {
    const context = await browser.newContext(devices['iPhone 13']);
    const phone = await openPage(context, '/remote.html', {clock: true});
    const remote = game(phone);
    await phone.clock.runFor(100);
    await expect(phone.locator('#quiz'), 'starting a game comes first').toBeFocused();
    await expectAccessible(phone, 'the remote control, to start a game');

    await phone.click('#startForm button[type=submit]');
    await expect(phone.locator('#message')).toHaveText('Pick a quiz.');
    await phone.selectOption('#quiz', 'g1');
    await phone.click('#startForm button[type=submit]');
    await expect(phone.locator('#message')).toHaveText('Pick a host PIN: 4 to 32 letters and digits.');
    await phone.fill('#newHostPin', 'Quiz42');
    await phone.press('#newHostPin', 'Enter');
    const start = await remote.last();
    expect(start).toEqual({action: 'join', role: 'control', gameId: 'g1', hostPin: 'Quiz42', screen: expect.stringMatching(/^[a-hjkmnp-z2-9]{8}$/)});
    // a second Start before the game is there would start another, taking the remote control from this one
    const sent = await remote.count();
    await expect(phone.locator('#startForm button[type=submit]'), 'Start waits for the game').toBeDisabled();
    await phone.press('#newHostPin', 'Enter');
    expect(await remote.count(), 'so it asks once').toBe(sent);

    const quiz = createGame(phone);
    await started(remote, quiz);
    await expect(phone.locator('#gameName')).toHaveText('Nerd quiz');
    await expect(phone.locator('#pin')).toHaveText(PIN);
    await expect(phone.locator('#screenLink')).toHaveAttribute('href', `${BASE}/host.html/${SCREEN}`);
    await expect(phone.locator('#screenCode')).toHaveText(SCREEN);
    await expect(phone.locator('#screens')).toHaveText('0 shared screens show the game');
    await expect(phone.locator('#status')).toHaveText('Waiting for players');
    await expect(phone.locator('#goButton'), 'Go! once someone has joined').toBeDisabled();
    await expect(phone.locator('#pauseButton'), 'Pause and Next only during the questions').toBeHidden();

    const update = (screens = 1) => remote.receive({action: 'remoteState', pin: PIN, state: {...quiz.remoteState(), screens}});
    await quiz.join('alice', 'troll');
    await update(2);
    await expect(phone.locator('#screens')).toHaveText('2 shared screens show the game');
    await expect(phone.locator('#players li span')).toHaveText(['alice', 'troll']);
    await expectAccessible(phone, 'the remote control in the lobby');
    await expect(phone.locator('#muteButton'), 'the lobby music can be muted too').toBeVisible();
    // a sound on the big screens, for fun: cheers, or sleigh bells with the Christmas theme
    await expect(phone.locator('#soundButton')).toHaveText('Play sound');
    await phone.click('#soundButton');
    expect(await remote.last()).toEqual({action: 'remote', pin: PIN, command: 'sound'});
    await expect(phone.locator('#pauseButton')).toBeHidden();
    await phone.click('button[aria-label="Remove troll"]');
    expect(await remote.last()).toEqual({action: 'remote', pin: PIN, command: 'remove', nick: 'troll'});

    await phone.click('#goButton');
    expect(await remote.last()).toEqual({action: 'remote', pin: PIN, command: 'go'});
    await quiz.start();
    await update();
    await expect(phone.locator('#status')).toHaveText('Question 1 of 2');
    await expect(phone.locator('#goButton')).toBeHidden();
    await expect(phone.locator('#nextButton')).toBeEnabled();
    await quiz.answer('alice', 'blue');
    await update();
    await expect(phone.locator('#status')).toHaveText('Question 1 of 2 · 1 of 2 answered');

    // the remote control keeps the game going too, also with no big screen
    await phone.clock.runFor(19000);
    expect((await remote.last()).action).toBe('remote');
    await phone.clock.runFor(1100);
    expect(await remote.last()).toEqual({action: 'tick', pin: PIN, step: 2});

    await phone.click('#pauseButton');
    expect(await remote.last()).toEqual({action: 'remote', pin: PIN, command: 'pause'});
    await quiz.pause();
    await update();
    await expect(phone.locator('#pauseButton')).toHaveAttribute('aria-pressed', 'true');
    await expect(phone.locator('#pauseButton')).toHaveText('Resume');
    await expectAccessible(phone, 'the remote control during a question');

    await phone.click('#nextButton');
    expect(await remote.last()).toEqual({action: 'remote', pin: PIN, command: 'next'});
    await quiz.next();
    await update();
    await expect(phone.locator('#status')).toHaveText('Showing the answers');
    const mute = phone.locator('#muteButton');
    await expect(mute).toHaveAttribute('aria-pressed', 'false');
    await mute.click();
    expect(await remote.last(), 'Mute silences all the big screens').toEqual({action: 'remote', pin: PIN, command: 'mute'});
    await quiz.mute();
    await update();
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    await expect(mute, 'the label stays: the pressed state says it is muted').toHaveText('Mute');
    await expect(phone.locator('#soundButton'), 'muted big screens play no sound').toBeDisabled();
    await quiz.next();
    await update();
    await expect(phone.locator('#status')).toHaveText('Showing the scores');

    while (quiz.game.step.phase !== 'over') {
        await quiz.next();
    }
    await update();
    await expect(phone.locator('#status')).toHaveText('The game is over');
    await expect(phone.locator('.controls')).toBeHidden();
    await expect(phone.locator('#newGameButton')).toHaveText('Host another game');
    await expect(phone.locator('#leaveButton')).toBeHidden();
    await expectAccessible(phone, 'the remote control when the game is over');
    expect(phone.errors).toEqual([]);
});

test('the remote control opens the big screen in a new tab, and a reload goes on controlling', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const control = await openPage(context, '/remote.html?game=g1');
    const remote = game(control);
    await control.fill('#newHostPin', 'Quiz42');
    await control.press('#newHostPin', 'Enter');
    await started(remote, createGame(control));
    const link = control.locator('#screenLink');
    await expect(link).toHaveAttribute('target', '_blank');
    await expectAccessible(control, 'the remote control with the big screen link');

    await context.addInitScript(fakeWebSocket);
    const [screen] = await Promise.all([context.waitForEvent('page'), link.click()]);
    screen.errors = [];
    screen.on('pageerror', (e) => screen.errors.push(e.message));
    await screen.waitForLoadState();
    await expect.poll(() => game(screen).sent()).toContainEqual({action: 'join', role: 'screen', screen: SCREEN});

    // a reload of the remote control goes on controlling the game
    await control.reload();
    await expect.poll(() => remote.last()).toEqual({action: 'join', role: 'remote', pin: PIN, hostPin: 'Quiz42'});
    await remote.receive({action: 'joinAck', pin: PIN, name: 'Nerd quiz', gameId: 'g1', screen: SCREEN});
    await expect(control.locator('#screenLink'), 'with the big screen link still there').toHaveAttribute('href', `${BASE}/host.html/${SCREEN}`);
    expect([...control.errors, ...screen.errors]).toEqual([]);
});

test('the remote control takes a game over with the game PIN and the host PIN', async ({browser}) => {
    const phone = await openPage(await browser.newContext(devices['iPhone 13']), '/remote.html');
    const remote = game(phone);
    // a form of its own under the start form, with its heading
    await expect(phone.locator('#connectForm')).toBeVisible();
    await expect(phone.getByRole('heading', {name: 'Control a running game'})).toBeVisible();
    await expect(phone.locator('#connectForm')).toHaveAccessibleName('Control a running game');
    await phone.click('#connectForm button[type=submit]');
    await expect(phone.locator('#message')).toHaveText('Enter the 5-digit game PIN.');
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
    await expect(phone.locator('#message')).toContainText('This game is locked');
    await remote.receive({action: 'joinAck', error: 'Game not found', errorType: 'wrongPin'});
    await expect(phone.locator('#message')).toHaveText('No game with that PIN.');
    await expect(phone.locator('#controlPanel')).toBeHidden();
    await expectAccessible(phone, 'the remote control with an error');

    await phone.fill('#hostPin', 'Quiz42');
    await phone.click('#connectForm button[type=submit]');
    await remote.receive({action: 'joinAck', pin: PIN, name: 'Nerd quiz', gameId: 'g1', screen: SCREEN});
    await remote.receive({action: 'remoteState', pin: PIN, state: createGame(phone, {nicks: ['alice']}).remoteState()});
    await expect(phone.locator('#controlPanel')).toBeVisible();
    await expect(phone.locator('#screenCode'), 'the screen code, for more big screens').toHaveText(SCREEN);

    // one remote control at a time: another device takes over
    await remote.receive({action: 'replaced', pin: PIN});
    await expect(phone.locator('#connectPanel')).toBeVisible();
    await expect(phone.locator('#gamePin'), 'open, to take the game back').toHaveValue(PIN);
    await expect(phone.locator('#message')).toHaveText('This game is now controlled from another device.');
    await phone.reload();
    await expect(phone.locator('#controlPanel'), 'and a reload does not take it back').toBeHidden();
    expect(phone.errors).toEqual([]);
});

test('a link to the remote control shows the forms; Leave lets the game go', async ({browser}) => {
    const phone = await openPage(await browser.newContext(devices['iPhone 13']), '/remote.html');
    let remote = game(phone);
    // the quiz picker draws its own arrow, not the browser's
    await expect(phone.locator('#quiz')).toHaveCSS('appearance', 'none');
    await expect(phone.locator('#quiz')).toHaveCSS('background-image', /chevron-down(-light)?\.svg/);
    await phone.fill('#gamePin', '12345');
    await phone.fill('#hostPin', 'Quiz42');
    await phone.click('#connectForm button[type=submit]');
    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz', screen: SCREEN});
    await expect(phone.locator('#controlPanel')).toBeVisible();

    // e.g. Host a game on the front page, in the same tab: no stuck in the old game
    await phone.goto('/index.html');
    await phone.goto('/remote.html');
    remote = game(phone);
    await expect(phone.locator('#startForm')).toBeVisible();
    await expect(phone.locator('#controlPanel')).toBeHidden();
    await expect.poll(() => remote.count()).toBe(0);

    await phone.fill('#gamePin', '12345');
    await phone.fill('#hostPin', 'Quiz42');
    await phone.click('#connectForm button[type=submit]');
    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz', screen: SCREEN});
    await remote.receive({action: 'remoteState', pin: '12345', state: {phase: 'lobby', players: []}});
    await expect(phone.locator('#leaveButton')).toHaveText('Leave this game');
    await phone.click('#leaveButton');
    await expect(phone.locator('#startForm')).toBeVisible();
    await expect(phone.locator('#controlPanel')).toBeHidden();
    await phone.reload();
    await expect(phone.locator('#startForm'), 'and a reload does not go back to it').toBeVisible();
    await expect.poll(() => game(phone).count()).toBe(0);
    expect(phone.errors).toEqual([]);
});

test('a site with a start PIN asks for it to start a game', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const plain = await openPage(context, '/remote.html');
    await expect(plain.locator('#quiz')).toBeVisible();
    await expect(plain.locator('#startPinField'), 'none without one').toBeHidden();
    await plain.close();

    const phone = await openPage(context, '/remote.html?startPin=1&game=g1');
    const remote = game(phone);
    await expect(phone.locator('#startPin')).toBeVisible();
    await expect(phone.locator('label[for=startPin]')).toHaveText('Start PIN');
    await expectAccessible(phone, 'the remote control with a start PIN');
    await phone.fill('#newHostPin', 'Quiz42');
    const sent = await remote.count();
    await phone.press('#newHostPin', 'Enter');
    await expect(phone.locator('#message')).toHaveText('Enter the start PIN.');
    await expect(phone.locator('#startPin')).toBeFocused();
    expect(await remote.count(), 'nothing sent without it').toBe(sent);

    await phone.fill('#startPin', ' Office7 ');
    await phone.press('#startPin', 'Enter');
    expect(await remote.last()).toMatchObject({action: 'join', role: 'control', gameId: 'g1', hostPin: 'Quiz42', startPin: 'Office7'});
    await remote.receive({action: 'joinAck', error: 'Wrong start PIN', errorType: 'wrongStartPin'});
    await expect(phone.locator('#message')).toHaveText('Wrong start PIN.');
    await expect(phone.locator('#startPin')).toHaveAttribute('aria-invalid', 'true');

    await phone.press('#startPin', 'Enter');
    await remote.receive({action: 'joinAck', error: 'Too many wrong start PINs', errorType: 'startLocked'});
    await expect(phone.locator('#message')).toHaveText('Too many wrong PINs. Try again later.');
    expect(phone.errors).toEqual([]);
});

test('the connection banner does not push the game controls over the buttons above them', async ({browser}) => {
    // tall enough for the lobby with one player: a longer list scrolls under the bar, as it should
    const context = await browser.newContext({viewport: {width: 777, height: 950}});
    const phone = await openPage(context, '/remote.html');
    const remote = game(phone);
    await phone.selectOption('#quiz', 'g1');
    await phone.fill('#newHostPin', 'Quiz42');
    await phone.press('#newHostPin', 'Enter');
    const quiz = createGame(phone);
    await quiz.join('alice');
    await started(remote, quiz);
    await phone.evaluate(() => (document.querySelector('#connection').textContent = 'Reconnected'));
    for (const phase of ['lobby', 'scores']) {
        await remote.receive({action: 'remoteState', pin: PIN, state: {...quiz.remoteState(), phase, canNext: true}});
        await expect(phone.locator('.action-bar button:visible').first()).toBeVisible();
        const fits = await phone.evaluate(() => document.documentElement.scrollHeight <= innerHeight);
        expect(fits, `no scrolling in the ${phase}`).toBe(true);
        const bar = await phone.locator('.action-bar').boundingBox();
        const shareButton = await phone.locator('#shareControl').boundingBox();
        expect(bar.y, `the bar below the control link in the ${phase}`).toBeGreaterThanOrEqual(shareButton.y + shareButton.height);
    }
});
