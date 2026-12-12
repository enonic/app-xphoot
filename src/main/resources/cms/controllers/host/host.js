const portalLib = require('/lib/xp/portal');
const contentLib = require('/lib/xp/content');
const thymeleafLib = require('/lib/thymeleaf');
const urls = require('/lib/xphoot/urls');
const assets = require('/lib/xphoot/assets');
const http = require('/lib/xphoot/http');
const pwa = require('/lib/xphoot/pwa');
const siteLib = require('/lib/xphoot/site');

const view = resolve('host.html');

/** The host screen, shown on the big screen. ?game=<id> picks a game, ready to start. */
exports.get = (req) => render(req?.params?.game);

/** The host screen, with the given game picked if there is one by that id. */
const render = (gameId) => {
    const games = getGames();
    const config = {
        wsUrl: urls.apiUrl('game-hub', {type: 'websocket'}),
        mediaUrl: urls.apiUrl('media'),
        trackUrl: urls.apiUrl('spotify-track'),
        songUrl: urls.apiUrl('song'),
        qrCodeUrl: urls.apiUrl('qrcode'),
        hostPinRequired: !!siteLib.getSiteConfig()?.hostPin,
        games,
        selectedGame: games.some((g) => g.id === gameId) ? gameId : ''
    };

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: http.NO_CACHE,
        body: thymeleafLib.render(view, {
            pwa: pwa.pageModel(),
            config: JSON.stringify(config),
            joinUrl: urls.getSiteUrl().replace(/^[a-z]+:\/\//i, ''),
            assets: assets.assetUrls({
                css: 'css/xphoot-host.css',
                logo: assets.logo(),
                js: 'js/xphoot-host.js',
                common: 'js/xphoot-common.js',
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};

exports.render = render;

const getGames = () => contentLib.query({
    start: 0,
    count: 1000,
    sort: 'modifiedTime DESC',
    contentTypes: [`${app.name}:game`]
}).hits.map(({_id, displayName, data}) => ({
    id: _id,
    name: displayName,
    musicUrl: data.soundtrack ? portalLib.attachmentUrl({id: data.soundtrack}) : ''
}));
