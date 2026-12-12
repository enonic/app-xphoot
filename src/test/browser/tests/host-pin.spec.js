// The host PIN: picked by the host for each game, needed to control it from another device
const {test, expect} = require('@playwright/test');
const {openPage, game, GAME, expectAccessible} = require('../helpers');

test('a game starts once its host has picked a host PIN', async ({browser}) => {
    const host = await openPage(await browser.newContext({viewport: {width: 1280, height: 720}}), '/host.html');
    const server = game(host);
    await expect(host.getByLabel('Host PIN')).toBeVisible();
    expect(await host.getAttribute('#hostPin', 'type'), 'masked').toBe('password');
    await expect(host.locator('#hostPinHint')).toContainText('4 to 32 letters and digits');
    await expect(host.getByRole('link', {name: 'Control a running game'})).toHaveAttribute('href', 'http://localhost/remote.html');

    // a quiz picked without a PIN waits for one
    await host.selectOption('#games', 'g1');
    await expect(host.locator('#selectError')).toHaveText('Pick a host PIN for this game: 4 to 32 letters and digits.');
    await expect(host.locator('#hostPin')).toBeFocused();
    await expect(host.locator('#hostPin')).toHaveAttribute('aria-invalid', 'true');
    await expect(host.locator('#games'), 'the quiz stays picked').toHaveValue('g1');
    await expect(host.locator('#startSelected')).toBeVisible();
    expect(await server.sent(), 'nothing is started').toEqual([]);
    await expectAccessible(host, 'the host PIN asked for');

    for (const pin of ['abc', 'no spaces']) {
        await host.fill('#hostPin', pin);
        await host.press('#hostPin', 'Enter');
        expect(await server.sent(), `not a host PIN: ${pin}`).toEqual([]);
    }

    await host.fill('#hostPin', 'Quiz42');
    await expect(host.locator('#hostPin'), 'typing clears the invalid mark').not.toHaveAttribute('aria-invalid');
    await host.press('#hostPin', 'Enter');
    expect(await server.last()).toEqual({action: 'join', role: 'host', gameId: 'g1', hostPin: 'Quiz42', hostKey: expect.any(String)});
    await server.receive({action: 'joinAck', game: GAME, pin: '12345'});
    await expect(host.locator('#joinPanel')).toBeVisible();
    expect(host.errors).toEqual([]);
});
