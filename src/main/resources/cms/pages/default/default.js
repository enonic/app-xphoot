const portalLib = require('/lib/xp/portal');
const thymeleafLib = require('/lib/thymeleaf');
const assets = require('/lib/xphoot/assets');
const http = require('/lib/xphoot/http');
const pwa = require('/lib/xphoot/pwa');
const i18n = require('/lib/xphoot/i18n');
const csp = require('/lib/xphoot/csp');

const view = resolve('default.html');

/** The site's front page: join a game, or host one. */
exports.get = (req) => {
    const lang = i18n.language(req);
    const sitePath = portalLib.getSite()._path;

    csp.page(req);

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: http.PAGE,
        body: thymeleafLib.render(view, {
            pwa: pwa.pageModel(),
            lang,
            t: i18n.phrases(lang, ['front']),
            hostUrl: portalLib.pageUrl({path: `${sitePath}/host`}),
            playerUrl: portalLib.pageUrl({path: `${sitePath}/player`}),
            assets: assets.assetUrls({
                css: 'css/main.css',
                logo: assets.logo(),
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};
