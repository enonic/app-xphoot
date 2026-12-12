var thymeleafLib = require('/lib/thymeleaf');
var urls = require('/lib/xphoot/urls');
var assets = require('/lib/xphoot/assets');

var view = resolve('master.html');

exports.get = function (req) {
    var url = urls.getSiteUrl();
    var params = {
        initUrl: urls.apiUrl('init', {params: {r: 'master'}}),
        joinUrl: url.indexOf('://') > 0 ? url.substring(url.indexOf('://') + 3) : url,
        assets: assets.assetUrls({
            css: 'css/xphoot-master.css',
            logo: 'img/logo.svg',
            js: 'js/xphoot-master.js'
        })
    };

    return {
        contentType: 'text/html',
        body: thymeleafLib.render(view, params)
    };
};
