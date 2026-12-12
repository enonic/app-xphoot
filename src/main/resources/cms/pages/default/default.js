var portalLib = require('/lib/xp/portal');
var thymeleafLib = require('/lib/thymeleaf');
var assets = require('/lib/xphoot/assets');

var view = resolve('default.html');

/** The site's front page: join a game, or host one. */
exports.get = function () {
    var sitePath = portalLib.getSite()._path;

    return {
        body: thymeleafLib.render(view, {
            masterUrl: portalLib.pageUrl({path: sitePath + '/master'}),
            playerUrl: portalLib.pageUrl({path: sitePath + '/player'}),
            assets: assets.assetUrls({
                css: 'css/main.css',
                logo: 'img/logo.svg'
            })
        })
    };
};
