const thymeleafLib = require('/lib/thymeleaf');
const urls = require('/lib/xphoot/urls');
const assets = require('/lib/xphoot/assets');
const http = require('/lib/xphoot/http');
const pwa = require('/lib/xphoot/pwa');

const view = resolve('player.html');

/** The player screen, used on phones. */
exports.get = () => {
    const config = {
        wsUrl: urls.apiUrl('game-hub', {type: 'websocket'})
    };

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: http.NO_CACHE,
        body: thymeleafLib.render(view, {
            pwa: pwa.pageModel(),
            config: JSON.stringify(config),
            assets: assets.assetUrls({
                css: 'css/xphoot-player.css',
                logo: 'img/logo.svg',
                js: 'js/xphoot-player.js',
                common: 'js/xphoot-common.js',
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};
