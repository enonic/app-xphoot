const portalLib = require('/lib/xp/portal');
const thymeleafLib = require('/lib/thymeleaf');
const assets = require('/lib/xphoot/assets');
const http = require('/lib/xphoot/http');
const pwa = require('/lib/xphoot/pwa');

const view = resolve('default.html');

/** The site's front page: join a game, or host one. */
exports.get = () => {
    const sitePath = portalLib.getSite()._path;

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: http.NO_CACHE,
        body: thymeleafLib.render(view, {
            pwa: pwa.pageModel(),
            hostUrl: portalLib.pageUrl({path: `${sitePath}/host`}),
            playerUrl: portalLib.pageUrl({path: `${sitePath}/player`}),
            assets: assets.assetUrls({
                css: 'css/main.css',
                logo: 'img/logo.svg',
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};
