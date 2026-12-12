var portalLib = require('/lib/xp/portal');
var thymeleafLib = require('/lib/thymeleaf');
var assets = require('/lib/xphoot/assets');
var http = require('/lib/xphoot/http');
var pwa = require('/lib/xphoot/pwa');

var view = resolve('default.html');

/** The site's front page: join a game, or host one. */
exports.get = function () {
    var sitePath = portalLib.getSite()._path;

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: http.NO_CACHE,
        body: thymeleafLib.render(view, {
            pwa: pwa.pageModel(),
            masterUrl: portalLib.pageUrl({path: sitePath + '/master'}),
            playerUrl: portalLib.pageUrl({path: sitePath + '/player'}),
            assets: assets.assetUrls({
                css: 'css/main.css',
                logo: 'img/logo.svg',
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};
