var portalLib = require('/lib/xp/portal');
var contentLib = require('/lib/xp/content');
var thymeleafLib = require('/lib/thymeleaf');
var urls = require('/lib/xphoot/urls');
var assets = require('/lib/xphoot/assets');
var http = require('/lib/xphoot/http');
var pwa = require('/lib/xphoot/pwa');
var siteLib = require('/lib/xphoot/site');

var view = resolve('host.html');

/** The host screen, shown on the big screen. */
exports.get = function () {
    var siteUrl = urls.getSiteUrl();
    var config = {
        wsUrl: urls.apiUrl('game-hub', {type: 'websocket'}),
        mediaUrl: urls.apiUrl('media'),
        trackUrl: urls.apiUrl('spotify-track'),
        qrCodeUrl: urls.apiUrl('qrcode'),
        hostPinRequired: !!(siteLib.getSiteConfig() || {}).hostPin,
        games: getGames()
    };

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: http.NO_CACHE,
        body: thymeleafLib.render(view, {
            pwa: pwa.pageModel(),
            config: JSON.stringify(config),
            joinUrl: siteUrl.replace(/^[a-z]+:\/\//i, ''),
            assets: assets.assetUrls({
                css: 'css/xphoot-host.css',
                logo: 'img/logo.svg',
                js: 'js/xphoot-host.js',
                common: 'js/xphoot-common.js',
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};

function getGames() {
    var result = contentLib.query({
        start: 0,
        count: 1000,
        sort: 'modifiedTime DESC',
        contentTypes: [app.name + ':game']
    });

    return result.hits.map(function (game) {
        return {
            id: game._id,
            name: game.displayName,
            musicUrl: game.data.soundtrack ? portalLib.attachmentUrl({id: game.data.soundtrack}) : ''
        };
    });
}
