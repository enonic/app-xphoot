const thymeleafLib = require('/lib/thymeleaf');
const urls = require('/lib/xphoot/urls');
const assets = require('/lib/xphoot/assets');
const http = require('/lib/xphoot/http');
const pwa = require('/lib/xphoot/pwa');
const i18n = require('/lib/xphoot/i18n');
const csp = require('/lib/xphoot/csp');

const view = resolve('player.html');

/** The player screen, used on phones. */
exports.get = (req) => {
    const lang = i18n.language(req);
    const t = i18n.phrases(lang, ['player', 'shape']);
    const config = {
        wsUrl: urls.apiUrl('game-hub', {type: 'websocket'}),
        lang,
        t
    };

    csp.page(req);

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: http.PAGE,
        body: thymeleafLib.render(view, {
            pwa: pwa.pageModel(),
            lang,
            t,
            config: JSON.stringify(config),
            assets: assets.assetUrls({
                css: 'css/xphoot-player.css',
                logo: assets.logo(),
                js: 'js/xphoot-player.js',
                common: 'js/xphoot-common.js',
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};
