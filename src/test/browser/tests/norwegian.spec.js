// A browser that asks for Norwegian (nb, nn or no) gets the pages in Norwegian.
const {test, expect} = require('@playwright/test');
const {openPage, game, expectAccessible} = require('../helpers');

const noMissingText = async (page) => {
    const text = await page.evaluate(() => document.documentElement.outerHTML);
    expect(text, 'every phrase is there').not.toMatch(/\?[a-z]+\.[\w.]+\?|undefined|NOT_TRANSLATED/);
};

test('player page in Norwegian', async ({browser}) => {
    const context = await browser.newContext({locale: 'nb-NO', viewport: {width: 390, height: 760}});
    const player = await openPage(context, '/player.html');
    const server = game(player);
    await expect(player.locator('html')).toHaveAttribute('lang', 'no');
    await expect(player.locator('label[for="nick"]')).toHaveText('Kallenavn');
    await player.click('#sendJoin');
    await expect(player.locator('#message')).toHaveText('Skriv inn den femsifrede spill-PIN-en fra storskjermen.');

    await player.fill('#pin', '12345');
    await player.fill('#nick', 'kari');
    await player.click('#sendJoin');
    await server.receive({action: 'joinAck', pin: '12345', nick: 'kari', sessionId: 's1'});
    await expect(player.locator('#readyTitle')).toHaveText('Du er med, kari!');

    await server.receive({action: 'questBegin', number: 1, question: {question: 'Q', red: 'A', blue: 'B'}});
    await player.click('#answerBlue');
    await expect(player.locator('#answerStatus')).toContainText('Svaret er sendt.');
    await expect(player.locator('#answerStatus')).toContainText('Du svarte Firkant: B.');
    await server.receive({action: 'questEnd', number: 1, correctAnswer: 'red',
        results: {ola: {points: 900, total: 900, place: 1}, kari: {points: 0, total: 0, place: 2}}});
    await expect(player.locator('#wrongAnswerPanel h1')).toHaveText('Feil!');
    await expect(player.locator('#wrongAnswerPanel .result-detail')).toHaveText('Riktig svar var Sirkel: A.');
    await expect(player.locator('#wrongAnswerPanel .result-place')).toHaveText('2. plass, 0 poeng');
    await noMissingText(player);
    await expectAccessible(player, 'Norwegian player result');

    await server.receive({action: 'quizEnd', scores: {ola: 900, kari: 1}});
    await expect(player.locator('#playerPos')).toHaveText('2. plass av 2');
    await expect(player.locator('#playerScore')).toHaveText('1 poeng');
    expect(player.errors).toEqual([]);
});

test('host page in Norwegian', async ({browser}) => {
    const context = await browser.newContext({locale: 'nn', viewport: {width: 1280, height: 800}});
    const host = await openPage(context, '/host.html');
    const server = game(host);
    await expect(host.locator('html')).toHaveAttribute('lang', 'no');
    await expect(host.locator('#games option').first()).toHaveText('Velg et spill å starte');
    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', pin: '12345', game: {id: 'g1', name: 'x', questions: [
        {question: 'Hvilken planet er rød?', red: 'Venus', blue: 'Mars', answer: 'blue'}]}});
    await expect(host.locator('#joinStart')).toContainText('Venter på spillere');
    await server.receive({action: 'playerJoined', nick: 'kari'});
    await expect(host.locator('#joinPlayersTitle')).toHaveText('1 spiller er med');
    await expect(host.locator('button.removePlayer')).toHaveAttribute('aria-label', 'Fjern kari');
    await host.click('button.removePlayer');
    await expect(host.locator('#joinStart'), 'the waiting text comes back when the lobby empties').toContainText('Venter på spillere');
    await server.receive({action: 'playerJoined', nick: 'ola'});
    await host.click('#joinStart', {force: true});
    await expect(host.locator('#nextButton')).toHaveText('Neste');
    await server.receive({action: 'playerAnswer', nick: 'ola', answer: 'blue', timeUsed: 1000, number: 1});
    await expect(host.locator('#answerChart figcaption')).toHaveText('Alle har svart', {timeout: 4000});
    await expect(host.locator('#answerChart')).toContainText('Firkant: Mars, riktig svar');
    await noMissingText(host);
    await expectAccessible(host, 'Norwegian host answers');
    expect(host.errors).toEqual([]);
});

test('front page follows the browser: English before Norwegian stays English', async ({browser}) => {
    const no = await openPage(await browser.newContext({locale: 'nb-NO'}), '/');
    await expect(no.locator('a.button')).toHaveText('Bli med i et spill');
    const en = await openPage(await browser.newContext({extraHTTPHeaders: {'Accept-Language': 'en-GB,nb;q=0.8'}}), '/');
    await expect(en.locator('a.button')).toHaveText('Join a game');
    const other = await openPage(await browser.newContext({locale: 'de-DE'}), '/');
    await expect(other.locator('a.button'), 'other languages get English').toHaveText('Join a game');
});
