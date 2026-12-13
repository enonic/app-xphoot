// Players may add a photo when they join: the phone makes it a small square JPEG, which the big screen and
// the remote control show next to the nick.
const {test, expect} = require('@playwright/test');
const {openPage, game, expectAccessible, createGame, openScreen, unsized} = require('../helpers');

/** A picture as a phone's file picker would give it: wide, red on the left and blue on the right, as PNG. */
const picture = async (page, width = 600, height = 300) => {
    const url = await page.evaluate(([w, h]) => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const context = canvas.getContext('2d');
        context.fillStyle = '#c00';
        context.fillRect(0, 0, w / 2, h);
        context.fillStyle = '#00c';
        context.fillRect(w / 2, 0, w / 2, h);
        return canvas.toDataURL('image/png');
    }, [width, height]);
    return {name: 'holiday.png', mimeType: 'image/png', buffer: Buffer.from(url.split(',')[1], 'base64')};
};

/** The size of an image data URL, and the colours at its left and right edges. */
const look = (page, url) => page.evaluate(async (src) => {
    // as an image: the page's policy lets no data URL be fetched
    const bitmap = new Image();
    bitmap.src = src;
    await bitmap.decode();
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const at = (x) => [...context.getImageData(x, bitmap.height / 2, 1, 1).data.slice(0, 3)];
    return {width: bitmap.width, height: bitmap.height, left: at(2), right: at(bitmap.width - 3)};
}, url);

test('a player adds a photo, which goes with the join', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html?pin=12345');
    const server = game(player);
    // without a photo: the circle and Add a picture beside it both pick one
    await expect(player.locator('#avatarFace')).toHaveAccessibleName('Add a picture');
    await expect(player.locator('#avatarPick')).toHaveText('Add a picture');
    await expect(player.locator('#avatarRemove')).toBeHidden();
    await expectAccessible(player, 'join without a photo');
    for (const button of ['#avatarFace', '#avatarPick']) {
        const [chooser] = await Promise.all([player.waitForEvent('filechooser'), player.click(button)]);
        expect(chooser.isMultiple(), `${button} opens the picker for one picture`).toBe(false);
    }

    // with a photo: the circle changes it, Remove picture is beside it
    await player.locator('#avatarInput').setInputFiles(await picture(player));
    await expect(player.locator('#avatarPreview')).toBeVisible();
    await expect(player.locator('#avatarFace')).toHaveAccessibleName('Change picture');
    await expect(player.locator('#avatarFace')).toBeFocused();
    await expect(player.locator('#avatarPick')).toBeHidden();
    await expect(player.locator('#avatarRemove')).toBeVisible();
    await expect(player.locator('#avatarRemove')).toHaveText('Remove picture');
    const [chooser] = await Promise.all([player.waitForEvent('filechooser'), player.click('#avatarFace')]);
    expect(chooser).toBeTruthy();
    await expectAccessible(player, 'join with a photo');

    await player.fill('#nick', 'alice');
    await expect(player.locator('#avatarFace'), 'the photo, not the initial').not.toHaveAttribute('data-initial');
    await player.press('#nick', 'Enter');
    const join = await server.last();
    expect(join).toMatchObject({action: 'join', role: 'player', nick: 'alice', pin: '12345'});
    expect(join.avatar).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    expect(join.avatar.length, 'small enough for the server').toBeLessThanOrEqual(30000);
    const photo = await look(player, join.avatar);
    expect([photo.width, photo.height], 'a square').toEqual([192, 192]);
    // the middle of the wide picture: red on the left, blue on the right
    expect(photo.left[0]).toBeGreaterThan(150);
    expect(photo.right[2]).toBeGreaterThan(150);

    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's1'});
    await expect(player.locator('#readyPanel .own-avatar img')).toBeVisible();
    await expect(player.locator('#readyPanel .own-avatar img')).toHaveAttribute('src', join.avatar);

    // a reload rejoins without sending the photo again, and still shows it at the end
    await player.reload();
    await expect.poll(async () => (await server.last())?.reconnectId).toBe('s1');
    const rejoin = await server.last();
    expect(rejoin).toMatchObject({action: 'join', nick: 'alice', reconnectId: 's1'});
    expect(rejoin.avatar, 'the game keeps the photo').toBeUndefined();
    await server.receive({action: 'joinAck', pin: '12345', nick: 'alice', sessionId: 's2'});
    await server.receive({action: 'quizEnd', scores: {alice: 900}});
    await expect(player.locator('#quizEndPanel .own-avatar img')).toHaveAttribute('src', join.avatar);
    expect(player.errors).toEqual([]);
});

test('the photo is up to the player', async ({browser}) => {
    const player = await openPage(await browser.newContext(), '/player.html?pin=12345');
    const server = game(player);

    await player.locator('#avatarInput').setInputFiles({name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello')});
    await expect(player.locator('#message')).toHaveText("Can't use that picture. Try another.");
    await expect(player.locator('#avatarPreview')).toBeHidden();

    await player.locator('#avatarInput').setInputFiles(await picture(player, 2000, 3000));
    await expect(player.locator('#avatarPreview')).toBeVisible();
    await expect(player.locator('#message'), 'a picture that works clears the error').toBeEmpty();
    await player.click('#avatarRemove');
    await expect(player.locator('#avatarPreview')).toBeHidden();
    await expect(player.locator('#avatarPick'), 'Remove picture gives way to Add a picture').toBeFocused();
    await expect(player.locator('#avatarFace')).toHaveAccessibleName('Add a picture');

    // no photo: the circle shows the first letter of the nick as it is typed, in the colour the big screen gives it
    const face = player.locator('#avatarFace');
    await expect(face.locator('.avatar-blank'), 'no nick yet: a blank figure').toBeVisible();
    await player.locator('#nick').pressSequentially('b');
    await expect(face).toHaveAttribute('data-initial', 'B');
    await expect(face).toHaveClass(/avatar-(red|blue|green|yellow)/);
    await expect(face.locator('.avatar-blank')).toBeHidden();
    await player.locator('#nick').press('Backspace');
    await expect(face).not.toHaveAttribute('data-initial');
    await expect(face.locator('.avatar-blank')).toBeVisible();
    await player.fill('#nick', 'bob');
    await expect(face).toHaveAttribute('data-initial', 'B');
    const color = colorOf('bob'); // as on the big screen
    expect(await face.evaluate((el) => getComputedStyle(el, '::before').textBox),
        'the capital centred in the circle, whatever the font puts above and below it').toMatch(/cap alphabetic/);
    await expect(face).toHaveClass(new RegExp(color));

    await player.press('#nick', 'Enter');
    expect((await server.last()).avatar, 'no photo').toBeUndefined();
    await server.receive({action: 'joinAck', pin: '12345', nick: 'bob', sessionId: 's1'});
    const own = player.locator('#readyPanel .own-avatar');
    await expect(own).toBeVisible();
    await expect(own).toHaveAttribute('data-initial', 'B');
    await expect(own).toHaveClass(new RegExp(color));
    await expect(own.locator('img')).toBeHidden();
    await server.receive({action: 'quizEnd', scores: {bob: 500}});
    const end = player.locator('#quizEndPanel .own-avatar');
    await expect(end, 'the end screen too').toHaveAttribute('data-initial', 'B');
    await expect(end).toHaveClass(new RegExp(color));
    expect(player.errors).toEqual([]);
});

/** The colour of a player's initial, as the pages pick it: the phone and the big screen must agree. */
const colorOf = (nick) => {
    let value = 0;
    for (const char of nick) {
        value = (value * 31 + char.codePointAt(0)) % 100003;
    }
    return `avatar-${['red', 'blue', 'green', 'yellow'][value % 4]}`;
};

/** A small JPEG photo, made in the page as the player page makes them. */
const jpeg = (page, color) => page.evaluate((fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d');
    context.fillStyle = fill;
    context.fillRect(0, 0, 64, 64);
    return canvas.toDataURL('image/jpeg', 0.8);
}, color);

test('the big screen shows the photos, and the first letter for players without one', async ({browser}) => {
    const screen = await openScreen(await browser.newContext({viewport: {width: 1280, height: 800}}));
    const quiz = createGame(screen);
    const photo = await jpeg(screen, '#0a0');
    await screen.evaluate((avatar) => window.__ws.receive({action: 'avatar', pin: '12345', nick: 'alice', avatar}), photo);
    await quiz.join('alice', 'bob');

    const alice = screen.locator('#players li').nth(0);
    await expect(alice.locator('img.avatar')).toHaveAttribute('src', photo);
    await expect(alice.locator('img.avatar')).toHaveAttribute('alt', '');
    const bob = screen.locator('#players li').nth(1);
    await expect(bob.locator('.avatar-initial')).toHaveAttribute('data-initial', 'B');
    await expect(bob.locator('.avatar-initial')).toHaveClass(new RegExp(colorOf('bob')));
    expect(await bob.locator('.avatar-initial').evaluate((el) => getComputedStyle(el, '::before').textBox)).toMatch(/cap alphabetic/);
    await expect(bob.locator('.avatar-initial')).toHaveAttribute('aria-hidden', 'true');
    await expect(screen.locator('#players li'), 'the text is the nicks').toHaveText(['alice', 'bob']);

    // a photo that comes after the player is on screen takes the letter's place; one that is not a JPEG is ignored
    await screen.evaluate(() => window.__ws.receive({action: 'avatar', pin: '12345', nick: 'bob', avatar: 'javascript:alert(1)'}));
    await expect(bob.locator('.avatar-initial')).toBeVisible();
    const bobPhoto = await jpeg(screen, '#a00');
    await screen.evaluate((avatar) => window.__ws.receive({action: 'avatar', pin: '12345', nick: 'bob', avatar}), bobPhoto);
    await expect(bob.locator('img.avatar')).toHaveAttribute('src', bobPhoto);

    await quiz.start();
    quiz.wait(3000);
    await quiz.answer('alice', 'blue');
    await quiz.answer('bob', 'red');
    for (let i = 0; i < 3; i++) {
        await quiz.next();
    }
    await screen.clock.runFor(2100 + 1500);
    await expect(screen.locator('#scoresPlayers li img.avatar')).toHaveCount(2);
    expect(await unsized(screen), 'photos have their size').toEqual([]);
    expect(screen.errors).toEqual([]);
});

test('the remote control shows the photos in the lobby, so the host can remove a player for one', async ({browser}) => {
    const phone = await openPage(await browser.newContext({viewport: {width: 390, height: 760}}), '/remote.html');
    const remote = game(phone);
    await phone.click('#controlTitle');
    await phone.fill('#gamePin', '12345');
    await phone.fill('#hostPin', 'Quiz42');
    await phone.click('#connectForm button[type=submit]');
    await remote.receive({action: 'joinAck', pin: '12345', name: 'Nerd quiz', screen: 'k3x9p2m7'});
    const photo = await jpeg(phone, '#0a0');
    await remote.receive({action: 'avatar', pin: '12345', nick: 'troll', avatar: photo});
    await remote.receive({action: 'remoteState', pin: '12345', state: {phase: 'lobby', players: ['troll', 'bob'], screens: 1}});

    await expect(phone.locator('#players li').nth(0).locator('img.avatar')).toHaveAttribute('src', photo);
    await expect(phone.locator('#players li').nth(1).locator('img.avatar')).toHaveClass(/avatar-none/);
    await phone.locator('#players li').nth(0).getByRole('button').click();
    expect(await remote.last()).toMatchObject({action: 'remote', pin: '12345', command: 'remove', nick: 'troll'});
    await expectAccessible(phone, 'lobby with photos');
    expect(await unsized(phone), 'photos have their size').toEqual([]);
    expect(phone.errors).toEqual([]);
});
