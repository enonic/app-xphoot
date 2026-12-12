var assetLib = require('/lib/enonic/asset');

/**
 * Builds lib-asset URLs for a map of name -> path (relative to /assets),
 * e.g. assetUrls({css: 'css/main.css'}) -> {css: '/.../_/com.enonic.app.xphoot:asset/<fingerprint>/css/main.css'}
 */
exports.assetUrls = function (paths) {
    var urls = {};
    Object.keys(paths).forEach(function (name) {
        urls[name] = assetLib.assetUrl({path: paths[name]});
    });
    return urls;
};
