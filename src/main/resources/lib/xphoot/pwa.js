// What makes xpHoot an installable web app: the manifest and service worker URLs, and the icons.
// Both are served from the site's own path (see mappings in cms/site.yaml), so the service worker can
// cover the front page, the player page and the master page.

var portalLib = require('/lib/xp/portal');
var assets = require('/lib/xphoot/assets');

var THEME_COLOR = '#51a8fa';

/** Path of the site's front page, without a trailing slash ('' when the site is at the root). */
function sitePath() {
    return portalLib.pageUrl({path: portalLib.getSite()._path}).replace(/\/+$/, '');
}

/** Pages the app and its service worker cover: everything under the site. */
function scope() {
    return sitePath() || '/';
}

function icons() {
    return assets.assetUrls({
        icon: 'img/icon.svg',
        touchIcon: 'img/apple-touch-icon.png'
    });
}

/** For the page templates: <head> links and the service worker registration. */
exports.pageModel = function () {
    var base = sitePath();
    var urls = icons();
    return {
        manifestUrl: base + '/manifest.webmanifest',
        swUrl: base + '/sw.js',
        swScope: scope(),
        icon: urls.icon,
        touchIcon: urls.touchIcon,
        themeColor: THEME_COLOR
    };
};

/** The web app manifest. */
exports.manifest = function () {
    var base = sitePath();
    var urls = icons();
    return {
        id: scope(),
        name: 'xpHoot',
        short_name: 'xpHoot',
        description: 'A live quiz game: join with your phone, or host a game on the big screen.',
        lang: 'en',
        start_url: scope(),
        scope: scope(),
        display: 'standalone',
        background_color: THEME_COLOR,
        theme_color: THEME_COLOR,
        icons: [
            {src: urls.icon, type: 'image/svg+xml', sizes: 'any', purpose: 'any'},
            {src: urls.icon, type: 'image/svg+xml', sizes: 'any', purpose: 'maskable'},
            {src: urls.touchIcon, type: 'image/png', sizes: '180x180', purpose: 'any'}
        ],
        shortcuts: [
            {name: 'Join a game', short_name: 'Join', url: base + '/player'},
            {name: 'Host a game', short_name: 'Host', url: base + '/master'}
        ]
    };
};

exports.scope = scope;
