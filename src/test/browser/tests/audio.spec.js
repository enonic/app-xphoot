// Question audio: the first source that has something to play.
const {test, expect} = require('@playwright/test');
const {openPage, game} = require('../helpers');

const startQuestion = async (browser, audio, previews) => {
    const host = await openPage(await browser.newContext({viewport: {width: 1280, height: 800}}), '/host.html');
    // previews by what is asked: the song API by its parameter (songId, deezerId), the media API as media
    const asked = [];
    for (const path of ['song', 'media']) {
        await host.route(`**/${path}?*`, (route) => {
            const params = new URL(route.request().url()).searchParams;
            const source = path === 'song' ? [...params.keys()][0] : path;
            asked.push(source);
            route.fulfill({json: {url: previews[source] ?? null}});
        });
    }
    const server = game(host);
    await host.fill('#hostPin', 'Quiz42');
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', pin: '12345', game: {id: 'g1', name: 'x', questions: [
        {question: 'Name the artist', red: 'A', blue: 'B', answer: 'red', audio}]}});
    await server.receive({action: 'playerJoined', nick: 'a'});
    await host.click('#joinStart', {force: true});
    return {host, asked};
};

const questionAudioSrc = (host) => host.evaluate(() => [...document.querySelectorAll('audio')].map((a) => a.getAttribute('src') || '').join('|'));

test('an Apple Music song plays its preview', async ({browser}) => {
    const {host, asked} = await startQuestion(browser, {songId: '111', deezerId: '501'},
        {songId: '/sample/song.m4a', deezerId: '/sample/deezer.mp3'});
    await expect.poll(() => questionAudioSrc(host)).toContain('/sample/song.m4a');
    expect(asked).toEqual(['songId']);
});

test('a Deezer song plays its preview', async ({browser}) => {
    const {host, asked} = await startQuestion(browser, {deezerId: '501', audioId: 'a1'}, {deezerId: '/sample/deezer.mp3'});
    await expect.poll(() => questionAudioSrc(host)).toContain('/sample/deezer.mp3');
    expect(asked).toEqual(['deezerId']);
});

test('without song previews, the Deezer song and then the file are tried', async ({browser}) => {
    const {host, asked} = await startQuestion(browser, {songId: '111', deezerId: '501', audioId: 'a1'},
        {songId: null, deezerId: null, media: '/sample/file.mp3'});
    await expect.poll(() => questionAudioSrc(host)).toContain('/sample/file.mp3');
    expect(asked).toEqual(['songId', 'deezerId', 'media']);
});
