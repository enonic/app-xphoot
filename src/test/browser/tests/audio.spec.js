// Question audio: the first source that has something to play.
const {test, expect} = require('@playwright/test');
const {openPage, game} = require('../helpers');

const startQuestion = async (browser, audio, previews) => {
    const host = await openPage(await browser.newContext({viewport: {width: 1280, height: 800}}), '/host.html');
    const asked = [];
    for (const [path, url] of Object.entries(previews)) {
        await host.route(`**/${path}?*`, (route) => {
            asked.push(path);
            route.fulfill({json: {url}});
        });
    }
    const server = game(host);
    await host.selectOption('#games', 'g1');
    await server.receive({action: 'joinAck', pin: '12345', game: {id: 'g1', name: 'x', questions: [
        {question: 'Name the artist', red: 'A', blue: 'B', answer: 'red', audio}]}});
    await server.receive({action: 'playerJoined', nick: 'a'});
    await host.click('#joinStart', {force: true});
    return {host, asked};
};

const questionAudioSrc = (host) => host.evaluate(() => [...document.querySelectorAll('audio')].map((a) => a.getAttribute('src') || '').join('|'));

test('a song plays its preview', async ({browser}) => {
    const {host, asked} = await startQuestion(browser, {songId: '111', trackId: 't1'}, {song: '/sample/song.m4a', track: '/sample/track.mp3'});
    await expect.poll(() => questionAudioSrc(host)).toContain('/sample/song.m4a');
    expect(asked).toEqual(['song']);
});

test('without a song preview, the old Spotify track and then the file are tried', async ({browser}) => {
    const {host, asked} = await startQuestion(browser, {songId: '111', trackId: 't1', audioId: 'a1'},
        {song: null, track: null, media: '/sample/file.mp3'});
    await expect.poll(() => questionAudioSrc(host)).toContain('/sample/file.mp3');
    expect(asked).toEqual(['song', 'track', 'media']);
});
