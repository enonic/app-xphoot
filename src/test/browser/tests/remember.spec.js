// The phone remembers the nickname and photo of the last game, until the player forgets them.
const {test, expect} = require('@playwright/test');
const {openPage, game, expectAccessible} = require('../helpers');

/** A small picture as a phone's file picker would give it. */
const picture = async (page) => {
    const url = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 300;
        canvas.height = 300;
        const context = canvas.getContext('2d');
        context.fillStyle = '#0a0';
        context.fillRect(0, 0, 300, 300);
        return canvas.toDataURL('image/png');
    });
    return {name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(url.split(',')[1], 'base64')};
};

const joinAs = async (page, nick) => {
    const server = game(page);
    await page.fill('#nick', nick);
    await page.press('#nick', 'Enter');
    const join = await server.last();
    // the server cleans the nickname up: that is the one remembered
    await server.receive({action: 'joinAck', pin: '12345', nick: nick.trim(), sessionId: 's1'});
    await expect(page.locator('#readyPanel')).toBeVisible();
    return {server, join};
};

test('the next game starts with the nickname and photo of the last one; Forget me clears them', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const first = await openPage(context, '/player.html?pin=12345');
    await expect(first.locator('#joinPanel'), 'the script has run').toBeVisible();
    await expect(first.locator('#remembered'), 'nothing to remember yet').toBeHidden();
    await first.locator('#avatarInput').setInputFiles(await picture(first));
    await expect(first.locator('#avatarPreview')).toBeVisible();
    const {join} = await joinAs(first, '  alice ');
    await first.close();

    // another game, in a new tab or the installed app opened again
    const next = await openPage(context, '/player.html?pin=12345');
    await expect(next.locator('#nick')).toHaveValue('alice');
    await expect(next.locator('#avatarPreview')).toBeVisible();
    await expect(next.locator('#avatarPreview')).toHaveAttribute('src', join.avatar);
    await expect(next.locator('#remembered')).toBeVisible();
    await expect(next.locator('#remembered')).toContainText('Remembered on this phone.');
    await expectAccessible(next, 'a remembered player');
    const server = game(next);
    await next.press('#nick', 'Enter');
    expect(await server.last(), 'the photo goes with the join').toMatchObject({action: 'join', nick: 'alice', avatar: join.avatar});
    await next.close();

    const again = await openPage(context, '/player.html?pin=12345');
    await again.click('#forgetMe');
    await expect(again.locator('#nick')).toHaveValue('');
    await expect(again.locator('#nick')).toBeFocused();
    await expect(again.locator('#avatarPreview')).toBeHidden();
    await expect(again.locator('#remembered')).toBeHidden();
    expect(await again.evaluate(() => localStorage.getItem('xphoot-profile'))).toBeNull();
    await again.close();

    const blank = await openPage(context, '/player.html?pin=12345');
    await expect(blank.locator('#joinPanel'), 'the script has run').toBeVisible();
    await expect(blank.locator('#nick')).toHaveValue('');
    await expect(blank.locator('#avatarPreview')).toBeHidden();
    await expect(blank.locator('#remembered')).toBeHidden();
    expect(blank.errors).toEqual([]);
});

test('a player the host removed keeps the nickname and photo, for the next game or to join again', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 390, height: 760}});
    const first = await openPage(context, '/player.html?pin=12345');
    const {server} = await joinAs(first, 'carol');
    await server.receive({action: 'removed'});
    await expect(first.locator('#message')).toContainText('The host removed you');
    await expect(first.locator('#nick'), 'still in the form').toHaveValue('carol');
    await expect(first.locator('#remembered')).toBeVisible();

    // joining again is a new join: the removed session stays out
    await first.click('#sendJoin');
    const rejoin = await server.last();
    expect(rejoin).toMatchObject({action: 'join', pin: '12345', nick: 'carol'});
    expect(rejoin.reconnectId).toBeUndefined();
    await first.close();

    const next = await openPage(context, '/player.html?pin=12345');
    await expect(next.locator('#nick')).toHaveValue('carol');
    await expect(next.locator('#remembered')).toBeVisible();
    expect(next.errors).toEqual([]);
});
