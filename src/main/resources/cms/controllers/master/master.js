var thymeleafLib = require('/lib/thymeleaf');
var urls = require('/lib/xphoot/urls');

var view = resolve('master.html');

exports.get = function (req) {
    var url = urls.getSiteUrl();
    var params = {
        joinUrl: url.indexOf('://') > 0 ? url.substring(url.indexOf('://') + 3) : url
    };

    return {
        contentType: 'text/html',
        body: thymeleafLib.render(view, params)
    };
};
