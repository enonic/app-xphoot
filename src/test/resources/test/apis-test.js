const {drain, fixtures, state, ok} = require('/test/mocks.js');

const json = (body) => JSON.stringify(body);

exports.testQrCode = () => {
    state.portalSiteConfig = null;
    const qrcode = require('/apis/qrcode/qrcode.js');
    let res = qrcode.GET({params: {pin: '12345', size: '300'}});
    ok(res.body === 'QR[https://quiz.example.com/site/player?pin=12345@300]', 'QR code for the player URL with the pin', res.body);
    ok(qrcode.GET({params: {pin: '12a45'}}).status === 400, 'invalid pin: 400');
    res = qrcode.GET({params: {pin: '12345', remote: 'true'}});
    ok(res.body.startsWith('QR[https://quiz.example.com/site/remote#pin=12345@'), 'a remote control code, with only the game PIN', res.body);
    res = qrcode.GET({params: {pin: '12345', size: 'huge'}});
    ok(/@400\]$/.test(res.body), 'bad size falls back to 400 px', res.body);
    ok(res.headers['Cache-Control'] === 'private, no-cache', 'QR code is revalidated', res.headers);
    ok(qrcode.GET({params: {pin: 'x'}}).headers['Cache-Control'] === 'no-store', 'errors are never stored');
    drain();
};

exports.testMedia = () => {
    const media = require('/apis/media/media.js');
    const imgUrl = (params) => media.GET({params}).body.url;
    ok(imgUrl({imageId: 'img1'}) === '/img/img1/full', 'image without height comes as it is');
    ok(imgUrl({imageId: 'img1', height: '345'}) === '/img/img1/height(400)', 'image height rounded up to a step');
    ok(imgUrl({imageId: 'img1', height: '1700'}) === '/img/img1/full', 'image never scaled above its size');
    ok(imgUrl({imageId: 'i1', height: '99999'}) === '/img/i1/height(4000)', 'image of unknown size capped');
    ok(imgUrl({imageId: 'i1', height: 'x'}) === '/img/i1/full' && imgUrl({imageId: 'i1', height: '-5'}) === '/img/i1/full',
        'bad height ignored');
    ok(imgUrl({imageId: 'svg1', height: '345'}) === '/img/svg1/full', 'an SVG image comes as it is');
    const sized = media.GET({params: {imageId: 'img1'}}).body;
    ok(sized.width === 1600 && sized.height === 900, 'an image comes with its size, for its shape before it loads', sized);
    ok(!('width' in media.GET({params: {imageId: 'i1'}}).body), 'not when the size is unknown');
    ok(!('width' in media.GET({params: {audioId: 'a1'}}).body), 'nor for audio');
    ok(media.GET({params: {audioId: 'svg1'}}).status === 404, 'an SVG image is no audio');
    ok(media.GET({params: {audioId: 'a1'}}).body.url === '/att/a1', 'audio url');
    ok(media.GET({params: {}}).status === 400, 'nothing: 400');
    ok(media.GET({params: {imageId: 'a1'}}).status === 404, 'audio is not an image');
    ok(media.GET({params: {audioId: 'i1'}}).status === 404, 'image is not audio');
    ok(media.GET({params: {imageId: 'g1'}}).status === 404, 'a game is no media');
    ok(media.GET({params: {imageId: 'missing'}}).status === 404, 'missing content: 404');
    ok(media.GET({params: {imageId: 'x'.repeat(500)}}).status === 404, 'overlong id: 404');
    ok(media.GET({params: {imageId: 'i1'}}).headers['Cache-Control'] === 'private, no-cache', 'media urls are revalidated');
};

// Apple's iTunes Search API, as far as the app uses it
const SONGS = {
    111: {kind: 'song', trackId: 111, trackName: 'Our House', artistName: 'Madness', collectionName: 'Madness',
        previewUrl: 'https://audio/111.m4a', artworkUrl60: 'https://art/111.jpg'},
    222: {kind: 'song', trackId: 222, trackName: 'Silent', artistName: 'Nobody', collectionName: 'Quiet'},
    333: {kind: 'song', trackId: 333, trackName: 'US only', artistName: 'Band', previewUrl: 'https://audio/333.m4a'}
};
const apple = ({url, params}) => {
    if (url === 'https://itunes.apple.com/lookup') {
        const song = SONGS[params.id];
        const inStore = song && (params.country === 'US' || params.id !== '333');
        return {status: 200, body: json({resultCount: inStore ? 1 : 0, results: inStore ? [song] : []})};
    }
    if (url === 'https://itunes.apple.com/search') {
        const all = Object.values(SONGS).filter((s) => s.previewUrl);
        return {status: 200, body: json({resultCount: all.length, results: all.slice(0, Number(params.limit))})};
    }
    return {status: 500, body: ''};
};

exports.testSongPreview = () => {
    state.http = apple;
    state.portalSiteConfig = {musicCountry: 'no'};
    const song = require('/apis/song/song.js');
    drain();
    let res = song.GET({params: {songId: '111'}});
    ok(res.body.url === 'https://audio/111.m4a', 'preview url of a song', res.body);
    let calls = drain().filter((e) => e.http);
    ok(calls.length === 1 && calls[0].params.country === 'NO' && calls[0].params.id === '111', 'looked up in the site country', calls);
    res = song.GET({params: {songId: '111'}});
    ok(res.body.url === 'https://audio/111.m4a' && drain().filter((e) => e.http).length === 0, 'the same song again comes from the cache');
    res = song.GET({params: {songId: '333'}});
    calls = drain().filter((e) => e.http);
    ok(res.body.url === 'https://audio/333.m4a' && calls.map((c) => c.params.country).join() === 'NO,US',
        'a song missing from the site store is played from the US store', calls);
    ok(song.GET({params: {songId: '222'}}).body.url === null, 'song without preview: null');
    ok(song.GET({params: {songId: '999'}}).body.url === null, 'unknown song: null');
    drain();
    ok(song.GET({params: {songId: 'x1'}}).body.url === null && !drain().some((e) => e.http), 'ids that are not numbers are not looked up');
    ok(song.GET({params: {}}).status === 400, 'no song id: 400');

    state.http = () => ({status: 503, body: ''});
    ok(song.GET({params: {songId: '444'}}).body.url === null, 'failed lookup: null');
    state.http = apple;
    SONGS[444] = {kind: 'song', trackId: 444, trackName: 'Back', previewUrl: 'https://audio/444.m4a'};
    ok(song.GET({params: {songId: '444'}}).body.url === 'https://audio/444.m4a', 'a failed lookup is not cached');
    ok(song.GET({params: {songId: '111'}}).headers['Cache-Control'] === 'private, no-cache', 'song urls are revalidated');
    state.portalSiteConfig = null;
    drain();
};

exports.testSongSelector = () => {
    state.http = apple;
    fixtures.siteConfig = {playerUrl: 'https://quiz.example.com/site', musicCountry: 'GB'};
    const selector = require('/admin/extensions/music/music.js');
    const params = {contentId: 'g1', repository: 'com.enonic.cms.xphoot', branch: 'draft'};
    drain();

    let res = selector.GET({params: {...params, query: 'house', start: '0', count: '10'}});
    ok(res.body.count === 2 && res.body.hits.map((h) => h.id).join() === '111,333', 'search finds songs with a preview', res.body);
    ok(res.body.hits[0].displayName === 'Our House' && res.body.hits[0].description === 'Madness - Madness'
       && res.body.hits[0].iconUrl === 'https://art/111.jpg', 'options show song, artist, album and cover', res.body.hits[0]);
    ok(/admin:extension.*extension=music/.test(res.body.hits[1].iconUrl), 'songs without cover get the extension icon', res.body.hits[1]);
    ok(res.body.total === 2, 'no more pages when the store has no more', res.body);
    let log = drain();
    ok(log.some((e) => e.content === 'getSiteConfig' && e.key === 'g1'), 'site config is read for the edited content', log);
    ok(log.some((e) => e.http && e.params.country === 'GB' && e.params.entity === 'song' && e.params.limit === '10'),
        'search asks the store of the music country', log);

    res = selector.GET({params: {...params, query: 'house', start: '0', count: '1'}});
    ok(res.body.count === 1 && res.body.total === 2, 'a full page tells Content Studio to ask for more', res.body);
    drain();

    res = selector.GET({params: {...params, ids: '["111","333","999"]'}});
    ok(res.body.count === 3 && res.body.hits[0].displayName === 'Our House', 'selected ids are shown', res.body);
    ok(res.body.hits[2].displayName === 'Song not in this store', 'an unknown song stays visible so it can be removed', res.body.hits[2]);
    log = drain();
    ok(!log.some((e) => e.http && e.params.id === '111'), 'songs found by search are not looked up again', log);

    state.http = () => ({status: 503, body: ''});
    res = selector.GET({params: {...params, ids: '777'}});
    ok(res.body.hits[0].displayName === 'Song not available right now', 'store down: the selection says so', res.body);
    res = selector.GET({params: {...params, query: 'x'}});
    ok(res.body.count === 0, 'store down: no search results', res.body);
    state.http = apple;
    fixtures.siteConfig = {playerUrl: 'https://quiz.example.com/site'};
    drain();
};

// Deezer's API, as far as the app uses it: errors come with status 200 and an error object
const TRACKS = {
    501: {id: 501, title: 'Our House', readable: true, preview: 'https://cdnt-preview.dzcdn.net/501.mp3?hdnea=exp=1',
        artist: {name: 'Madness'}, album: {title: 'The Rise & Fall', cover_small: 'https://cdn-images.dzcdn.net/501.jpg'}},
    502: {id: 502, title: 'Blocked', readable: false, preview: 'https://cdnt-preview.dzcdn.net/502.mp3', artist: {name: 'X'}, album: {}},
    503: {id: 503, title: 'No preview', readable: true, preview: '', artist: {name: 'Y'}, album: {title: 'Z'}}
};
const deezerApi = ({url, params}) => {
    const track = /^https:\/\/api\.deezer\.com\/track\/(\d+)$/.exec(url);
    if (track) {
        return {status: 200, body: json(TRACKS[track[1]] ?? {error: {type: 'DataException', message: 'no data', code: 800}})};
    }
    if (url === 'https://api.deezer.com/search') {
        const all = Object.values(TRACKS);
        const start = Number(params.index);
        const data = all.slice(start, start + Number(params.limit));
        return {status: 200, body: json({data, total: all.length, ...(start + data.length < all.length ? {next: 'more'} : {})})};
    }
    return {status: 500, body: ''};
};

exports.testDeezer = () => {
    state.http = deezerApi;
    const selector = require('/admin/extensions/deezer/deezer.js');
    const params = {contentId: 'g1', repository: 'com.enonic.cms.xphoot', branch: 'draft'};
    drain();

    let res = selector.GET({params: {...params, query: 'house', start: '0', count: '10'}});
    ok(res.body.count === 1 && res.body.hits[0].id === '501', 'search finds playable songs with a preview', res.body);
    ok(res.body.hits[0].displayName === 'Our House' && res.body.hits[0].description === 'Madness - The Rise & Fall'
       && res.body.hits[0].iconUrl === 'https://cdn-images.dzcdn.net/501.jpg', 'options show song, artist, album and cover', res.body.hits[0]);
    ok(res.body.total === 1, 'no more pages when Deezer has no more', res.body);
    const search = drain().find((e) => e.http);
    ok(search.params.q === 'house' && search.params.index === '0' && search.params.limit === '10', 'search paging', search);
    res = selector.GET({params: {...params, query: 'home', start: '0', count: '1'}});
    ok(res.body.total === 2, 'more pages tell Content Studio to ask for more', res.body);

    // pages of Deezer's results with no song to play: Content Studio has had 501 and asks for the next
    TRACKS[505] = {...TRACKS[501], id: 505, title: 'After the silence'};
    drain();
    res = selector.GET({params: {...params, query: 'silence', start: '0', count: '1'}});
    ok(res.body.count === 1 && res.body.hits[0].id === '501' && res.body.total === 2, 'the first song with a preview', res.body);
    res = selector.GET({params: {...params, query: 'silence', start: '1', count: '1'}});
    ok(res.body.count === 1 && res.body.hits[0].id === '505', 'the next comes after results it cannot play', res.body);
    const indexes = drain().filter((e) => e.http).map((e) => e.params.index);
    ok(indexes.join() === '0,1,2,3', 'each of Deezer\'s results is asked for once', indexes);
    delete TRACKS[505];

    drain();
    res = selector.GET({params: {...params, ids: '["501","999"]'}});
    ok(res.body.count === 2 && res.body.hits[0].displayName === 'Our House', 'selected ids are shown', res.body);
    ok(res.body.hits[1].displayName === 'Song not on Deezer' && /extension=deezer/.test(res.body.hits[1].iconUrl),
        'an unknown song stays visible so it can be removed', res.body.hits[1]);
    ok(!drain().some((e) => e.url === 'https://api.deezer.com/track/501'), 'songs found by search are not looked up again');
    state.http = () => ({status: 503, body: ''});
    res = selector.GET({params: {...params, ids: '777'}});
    ok(res.body.hits[0].displayName === 'Song not available right now' && /Deezer did not answer/.test(res.body.hits[0].description),
        'Deezer down: the selection says so', res.body);

    state.http = deezerApi;
    const song = require('/apis/song/song.js');
    drain();
    ok(song.GET({params: {deezerId: '501'}}).body.url === TRACKS[501].preview, 'preview url of a Deezer song');
    ok(song.GET({params: {deezerId: '501'}}).body.url === TRACKS[501].preview && drain().filter((e) => e.http).length === 1,
        'the same song again comes from the cache');
    ok(song.GET({params: {deezerId: '502'}}).body.url === null, 'a song that cannot be played: null');
    ok(song.GET({params: {deezerId: '503'}}).body.url === null, 'a song without preview: null');
    ok(song.GET({params: {deezerId: '999'}}).body.url === null, 'unknown song: null');
    drain();
    ok(song.GET({params: {deezerId: '../x'}}).body.url === null && !drain().some((e) => e.http), 'ids that are not numbers are not looked up');
    state.http = () => ({status: 200, body: json({error: {code: 4, message: 'Quota limit exceeded'}})});
    ok(song.GET({params: {deezerId: '504'}}).body.url === null, 'a Deezer error: null');
    state.http = deezerApi;
    TRACKS[504] = {...TRACKS[501], id: 504};
    ok(song.GET({params: {deezerId: '504'}}).body.url === TRACKS[501].preview, 'a failed lookup is not cached');
    state.http = (params) => (params.url.startsWith('https://itunes.apple.com/') ? apple(params) : deezerApi(params));
    ok(song.GET({params: {songId: '111', deezerId: '501'}}).body.url === 'https://audio/111.m4a', 'the Apple Music song when both are given');
    drain();
};
