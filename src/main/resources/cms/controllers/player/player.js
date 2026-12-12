var thymeleafLib = require('/lib/thymeleaf');
var assets = require('/lib/xphoot/assets');

var view = resolve('player.html');

exports.get = function (req) {
    var params = {
        assets: assets.assetUrls({
            css: 'css/xphoot-player.css',
            logo: 'img/logo.svg',
            js: 'js/xphoot-player.js'
        })
    };

    return {
        contentType: 'text/html',
        body: thymeleafLib.render(view, params)
    };
};
