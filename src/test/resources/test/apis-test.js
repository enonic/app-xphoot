const {drain, fixtures, state, ok} = require('/test/mocks.js');

const json = (body) => JSON.stringify(body);

exports.testQrCode = () => {
    state.portalSiteConfig = null;
    const qrcode = require('/apis/qrcode/qrcode.js');
    let res = qrcode.get({params: {pin: '12345', size: '300'}});
    ok(res.body === 'QR[https://quiz.example.com/site/player?pin=12345@300]', 'QR code for the player URL with the pin', res.body);
    ok(qrcode.get({params: {pin: '12a45'}}).status === 400, 'invalid pin: 400');
    res = qrcode.get({params: {pin: '12345', size: 'huge'}});
    ok(/@400\]$/.test(res.body), 'bad size falls back to 400 px', res.body);
    ok(res.headers['Cache-Control'] === 'private, no-cache', 'QR code is revalidated', res.headers);
    ok(qrcode.get({params: {pin: 'x'}}).headers['Cache-Control'] === 'no-store', 'errors are never stored');
    drain();
};

exports.testMedia = () => {
    const media = require('/apis/media/media.js');
    const imgUrl = (params) => media.get({params}).body.url;
    ok(imgUrl({imageId: 'img1'}) === '/img/img1/full', 'image without height comes as it is');
    ok(imgUrl({imageId: 'img1', height: '345'}) === '/img/img1/height(400)', 'image height rounded up to a step');
    ok(imgUrl({imageId: 'img1', height: '1700'}) === '/img/img1/full', 'image never scaled above its size');
    ok(imgUrl({imageId: 'i1', height: '99999'}) === '/img/i1/height(4000)', 'image of unknown size capped');
    ok(imgUrl({imageId: 'i1', height: 'x'}) === '/img/i1/full' && imgUrl({imageId: 'i1', height: '-5'}) === '/img/i1/full',
        'bad height ignored');
    ok(media.get({params: {audioId: 'a1'}}).body.url === '/att/a1', 'audio url');
    ok(media.get({params: {}}).status === 400, 'nothing: 400');
    ok(media.get({params: {imageId: 'a1'}}).status === 404, 'audio is not an image');
    ok(media.get({params: {audioId: 'i1'}}).status === 404, 'image is not audio');
    ok(media.get({params: {imageId: 'g1'}}).status === 404, 'a game is no media');
    ok(media.get({params: {imageId: 'missing'}}).status === 404, 'missing content: 404');
    ok(media.get({params: {imageId: 'x'.repeat(500)}}).status === 404, 'overlong id: 404');
    ok(media.get({params: {imageId: 'i1'}}).headers['Cache-Control'] === 'private, no-cache', 'media urls are revalidated');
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
    let res = song.get({params: {songId: '111'}});
    ok(res.body.url === 'https://audio/111.m4a', 'preview url of a song', res.body);
    let calls = drain().filter((e) => e.http);
    ok(calls.length === 1 && calls[0].params.country === 'NO' && calls[0].params.id === '111', 'looked up in the site country', calls);
    res = song.get({params: {songId: '111'}});
    ok(res.body.url === 'https://audio/111.m4a' && drain().filter((e) => e.http).length === 0, 'the same song again comes from the cache');
    res = song.get({params: {songId: '333'}});
    calls = drain().filter((e) => e.http);
    ok(res.body.url === 'https://audio/333.m4a' && calls.map((c) => c.params.country).join() === 'NO,US',
        'a song missing from the site store is played from the US store', calls);
    ok(song.get({params: {songId: '222'}}).body.url === null, 'song without preview: null');
    ok(song.get({params: {songId: '999'}}).body.url === null, 'unknown song: null');
    drain();
    ok(song.get({params: {songId: 'x1'}}).body.url === null && !drain().some((e) => e.http), 'ids that are not numbers are not looked up');
    ok(song.get({params: {}}).status === 400, 'no song id: 400');

    state.http = () => ({status: 503, body: ''});
    ok(song.get({params: {songId: '444'}}).body.url === null, 'failed lookup: null');
    state.http = apple;
    SONGS[444] = {kind: 'song', trackId: 444, trackName: 'Back', previewUrl: 'https://audio/444.m4a'};
    ok(song.get({params: {songId: '444'}}).body.url === 'https://audio/444.m4a', 'a failed lookup is not cached');
    ok(song.get({params: {songId: '111'}}).headers['Cache-Control'] === 'private, no-cache', 'song urls are revalidated');
    state.portalSiteConfig = null;
    drain();
};

exports.testSongSelector = () => {
    state.http = apple;
    fixtures.siteConfig = {playerUrl: 'https://quiz.example.com/site', musicCountry: 'GB'};
    const selector = require('/admin/extensions/music/music.js');
    const params = {contentId: 'g1', repository: 'com.enonic.cms.xphoot', branch: 'draft'};
    drain();

    let res = selector.get({params: {...params, query: 'house', start: '0', count: '10'}});
    ok(res.body.count === 2 && res.body.hits.map((h) => h.id).join() === '111,333', 'search finds songs with a preview', res.body);
    ok(res.body.hits[0].displayName === 'Our House' && res.body.hits[0].description === 'Madness - Madness'
       && res.body.hits[0].iconUrl === 'https://art/111.jpg', 'options show song, artist, album and cover', res.body.hits[0]);
    ok(/admin:extension.*extension=music/.test(res.body.hits[1].iconUrl), 'songs without cover get the extension icon', res.body.hits[1]);
    ok(res.body.total === 2, 'no more pages when the store has no more', res.body);
    let log = drain();
    ok(log.some((e) => e.content === 'getSiteConfig' && e.key === 'g1'), 'site config is read for the edited content', log);
    ok(log.some((e) => e.http && e.params.country === 'GB' && e.params.entity === 'song' && e.params.limit === '10'),
        'search asks the store of the music country', log);

    res = selector.get({params: {...params, query: 'house', start: '0', count: '1'}});
    ok(res.body.count === 1 && res.body.total === 2, 'a full page tells Content Studio to ask for more', res.body);
    drain();

    res = selector.get({params: {...params, ids: '["111","333","999"]'}});
    ok(res.body.count === 3 && res.body.hits[0].displayName === 'Our House', 'selected ids are shown', res.body);
    ok(res.body.hits[2].displayName === 'Song not in this store', 'an unknown song stays visible so it can be removed', res.body.hits[2]);
    log = drain();
    ok(!log.some((e) => e.http && e.params.id === '111'), 'songs found by search are not looked up again', log);

    state.http = () => ({status: 503, body: ''});
    res = selector.get({params: {...params, ids: '777'}});
    ok(res.body.hits[0].displayName === 'Song not available right now', 'store down: the selection says so', res.body);
    res = selector.get({params: {...params, query: 'x'}});
    ok(res.body.count === 0, 'store down: no search results', res.body);
    state.http = apple;
    fixtures.siteConfig = {playerUrl: 'https://quiz.example.com/site'};
    drain();
};

const SPOTIFY = {
    spotifyClientId: 'cid',
    spotifyClientSecret: 'secret'
};
const spotifyApi = ({url}) => {
    if (url.includes('accounts.spotify.com')) {
        return {status: 200, body: json({access_token: 'tok'})};
    }
    if (url.includes('/v1/search')) {
        return {
            status: 200, body: json({
                tracks: {
                    total: 42, items: [
                        {id: 't1', name: 'Song', preview_url: 'https://p/1', artists: [{name: 'Band'}], album: {name: 'LP', images: [{url: 'big'}, {url: 'small'}]}},
                        {id: 't2', name: 'Other', preview_url: null, artists: [], album: {images: []}}
                    ]
                }
            })
        };
    }
    if (url.includes('/v1/tracks/')) {
        const id = url.substring(url.lastIndexOf('/') + 1);
        return id === 'missing' ? {status: 404, body: ''}
                                : {status: 200, body: json({id, name: `Track ${id}`, preview_url: `https://p/${id}`, artists: [{name: 'A'}], album: {name: 'B', images: []}})};
    }
    return {status: 500, body: ''};
};

exports.testSpotify = () => {
    state.http = spotifyApi;
    fixtures.siteConfig = {...SPOTIFY};
    const ext = require('/admin/extensions/spotify/spotify.js');
    const params = {contentId: 'g1', repository: 'com.enonic.cms.xphoot', branch: 'draft'};
    drain();

    let res = ext.get({params: {...params, query: 'song', start: '0', count: '10'}});
    ok(res.body.count === 2 && res.body.total === 42, 'search returns hits', res.body);
    ok(res.body.hits[0].description === '♫ Band - LP', 'preview tracks are marked', res.body.hits[0]);
    ok(res.body.hits[0].iconUrl === 'small', 'smallest album image is used', res.body.hits[0]);
    ok(/admin:extension.*extension=spotify/.test(res.body.hits[1].iconUrl), 'tracks without image get the extension icon', res.body.hits[1]);
    drain();
    res = ext.get({params: {...params, ids: '["t1","x9"]'}});
    ok(res.body.count === 2 && res.body.hits[1].displayName === 'Track x9', 'selected ids are looked up (JSON array)', res.body);
    ok(!drain().some((e) => e.url?.includes('/tracks/t1')), 'cached option is not fetched again');
    ok(ext.get({params: {...params, ids: 'missing'}}).body.count === 0, 'unknown track is left out');

    fixtures.siteConfig = {};
    res = ext.get({params: {...params, ids: '["t1"]'}});
    ok(res.body.count === 1 && res.body.hits[0].displayName === 'Spotify track not available', 'not configured: selected ids still shown', res.body);
    ok(ext.get({params: {...params, query: 'x'}}).body.count === 0, 'not configured: no search results');

    fixtures.siteConfig = {...SPOTIFY};
    state.portalSiteConfig = null;
    const track = require('/apis/spotify-track/spotify-track.js');
    ok(track.get({params: {trackId: 'abc'}}).body.url === 'https://p/abc', 'preview url via site lookup');
    ok(track.get({params: {}}).status === 400, 'no track id: 400');
    drain();
    ok(track.get({params: {trackId: 'abc'}}).body.url === 'https://p/abc' && !drain().some((e) => e.http), 'the same track again comes from the cache');
    state.http = () => ({status: 500, body: ''});
    ok(track.get({params: {trackId: 'down'}}).body.url === null, 'failed lookup: null');
    state.http = spotifyApi;
    ok(track.get({params: {trackId: 'down'}}).body.url === 'https://p/down', 'a failed lookup is not cached');
    fixtures.siteConfig = {playerUrl: 'https://quiz.example.com/site'};
    drain();
};
