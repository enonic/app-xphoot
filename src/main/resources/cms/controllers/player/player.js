var thymeleafLib = require('/lib/thymeleaf');
var urls = require('/lib/xphoot/urls');
var assets = require('/lib/xphoot/assets');

var view = resolve('player.html');

/** The player screen, used on phones. */
exports.get = function () {
    var config = {
        wsUrl: urls.apiUrl('game-hub', {type: 'websocket'})
    };

    return {
        contentType: 'text/html',
        body: thymeleafLib.render(view, {
            config: JSON.stringify(config),
            assets: assets.assetUrls({
                css: 'css/xphoot-player.css',
                logo: 'img/logo.svg',
                js: 'js/xphoot-player.js'
            })
        })
    };
};
