// Question audio: the first source that has something to play.
const {test, expect} = require('@playwright/test');
const {openScreen, createGame, game, expectAccessible, PIN} = require('../helpers');

const startQuestion = async (browser, audio, previews, {blockAutoplay = false, background = false} = {}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    if (background) {
        // a tab behind another, e.g. the big screen's while the remote control's is in use: no animation frames
        await context.addInitScript(() => {
            Object.defineProperty(document, 'hidden', {get: () => true});
            Object.defineProperty(document, 'visibilityState', {get: () => 'hidden'});
            window.requestAnimationFrame = () => 0;
        });
    }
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
    // e.g. a tab opened from the remote control, behind the one in use: it asks for the click
    await expect(host.locator('#soundBlocked')).toHaveText('Click for sound');
    await expectAccessible(host, 'the screen asking for a click for sound');
    expect(await host.evaluate(() => window.__played)).toBeUndefined();
    await host.click('#soundBlocked');
    await expect.poll(() => host.evaluate(() => window.__played), 'the click plays the question music').toContain('questionAudio');
    await expect(host.locator('#soundBlocked')).toBeHidden();
    expect(host.errors.filter((e) => !/song\.m4a|Failed to load|NotSupported/.test(e))).toEqual([]);
});

test('the music fades in on a big screen behind another tab', async ({browser}) => {
    const {host} = await startQuestion(browser, {songId: '111'}, {songId: '/sample/song.m4a'}, {background: true});
    await expect.poll(() => questionAudioSrc(host)).toContain('/sample/song.m4a');
    await expect.poll(() => host.evaluate(() => document.querySelector('#questionAudio').volume), 'not stuck at 0').toBeGreaterThan(0.5);
});

test('a question\'s music comes before the remote control\'s sound', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    // what plays and stops, by element; the samples are no real music
    await context.addInitScript(() => {
        window.__media = [];
        HTMLMediaElement.prototype.play = function () {
            window.__media.push(`play ${this.id}`);
            return Promise.resolve();
        };
        HTMLMediaElement.prototype.pause = function () {
            window.__media.push(`pause ${this.id}`);
        };
    });
    const page = await context.newPage();
    await page.route('**/song?*', (route) => route.fulfill({json: {url: '/sample/song.m4a'}}));
    const host = await openScreen({newPage: async () => page}, {clock: false});
    const server = game(host);
    const quiz = createGame(host, {quiz: {id: 'g1', name: 'x', questions: [{question: 'Name the artist', red: 'A', blue: 'B', answer: 'red', audio: {songId: '111'}}]}, nicks: ['a']});
    await quiz.show();
    const media = () => host.evaluate(() => window.__media);

    await server.receive({action: 'sound', pin: PIN});
    await expect.poll(media, 'the lobby has no question music: the sound plays').toContain('play soundAudio');
    await quiz.start();
    await expect.poll(media).toContain('play questionAudio');
    const played = await media();
    expect(played.indexOf('pause soundAudio'), 'the question stops the sound first').toBeGreaterThan(played.indexOf('play soundAudio'));
    expect(played.indexOf('pause soundAudio')).toBeLessThan(played.indexOf('play questionAudio'));

    await server.receive({action: 'sound', pin: PIN});
    await host.waitForTimeout(200);
    expect((await media()).filter((m) => m === 'play soundAudio'), 'no sound over the question music').toHaveLength(1);
    expect(host.errors.filter((e) => !/song\.m4a|Failed to load|NotSupported/.test(e))).toEqual([]);
});

test('a slow song lookup does not play over the next question', async ({browser}) => {
    const page = await (await browser.newContext({viewport: {width: 1280, height: 800}})).newPage();
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route('**/song?*', async (route) => {
        const songId = new URL(route.request().url()).searchParams.get('songId');
        if (songId === '111') {
            await held; // the first question's song answers late
        }
        await route.fulfill({json: {url: `/sample/song-${songId}.m4a`}});
    });
    const host = await openScreen({newPage: async () => page}, {clock: false});
    const questions = ['111', '222'].map((songId) => ({question: 'Name the artist', red: 'A', blue: 'B', answer: 'red', audio: {songId}}));
    const quiz = createGame(host, {quiz: {id: 'g1', name: 'x', questions}, nicks: ['a']});
    await quiz.start();
    while (quiz.game.number < 2 || quiz.game.step.phase !== 'question') {
        await quiz.next(); // the host skips on
    }
    await expect.poll(() => questionAudioSrc(host)).toContain('/sample/song-222.m4a');
    release();
    await host.waitForTimeout(300);
    expect(await questionAudioSrc(host), 'the second question keeps its song').toContain('/sample/song-222.m4a');
});
