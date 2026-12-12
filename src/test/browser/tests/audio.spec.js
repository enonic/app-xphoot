// Question audio: the first source that has something to play.
const {test, expect} = require('@playwright/test');
const {openScreen, createGame} = require('../helpers');

const startQuestion = async (browser, audio, previews, {blockAutoplay = false} = {}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    if (blockAutoplay) {
        // as browsers do until the page has had a click
        await context.addInitScript(() => {
            let clicked = false;
            addEventListener('click', () => (clicked = true), true);
            addEventListener('keydown', () => (clicked = true), true);
            const play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function () {
                if (!clicked) {
                    return Promise.reject(new DOMException('No click yet', 'NotAllowedError'));
                }
                window.__played = [...(window.__played ?? []), this.id];
                return play.call(this).catch(() => undefined); // the samples are no real music
            };
        });
    }
    const page = await context.newPage();
    // previews by what is asked: the song API by its parameter (songId, deezerId), the media API as media
    const asked = [];
    for (const path of ['song', 'media']) {
        await page.route(`**/${path}?*`, (route) => {
            const params = new URL(route.request().url()).searchParams;
            const source = path === 'song' ? [...params.keys()][0] : path;
            asked.push(source);
            route.fulfill({json: {url: previews[source] ?? null}});
        });
    }
    const host = await openScreen({newPage: async () => page}, {clock: false});
    const quiz = createGame(host, {quiz: {id: 'g1', name: 'x', questions: [{question: 'Name the artist', red: 'A', blue: 'B', answer: 'red', audio}]}, nicks: ['a']});
    await quiz.start();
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

test('when the browser wants a click first, the first click on the big screen starts the sound', async ({browser}) => {
    const {host} = await startQuestion(browser, {songId: '111'}, {songId: '/sample/song.m4a'}, {blockAutoplay: true});
    await expect.poll(() => questionAudioSrc(host)).toContain('/sample/song.m4a');
    await expect(host.locator('button:visible'), 'no button asks for it').toHaveCount(0);
    expect(await host.evaluate(() => window.__played)).toBeUndefined();
    await host.mouse.dblclick(640, 400); // e.g. for full screen
    await expect.poll(() => host.evaluate(() => window.__played), 'the click plays the question music').toContain('questionAudio');
    expect(host.errors.filter((e) => !/song\.m4a|Failed to load|NotSupported/.test(e))).toEqual([]);
});
