var pwa = require('/lib/xphoot/pwa');
var http = require('/lib/xphoot/http');

/** The web app manifest, at <site>/manifest.webmanifest: makes xpHoot installable. */
exports.get = function () {
    return {
        contentType: 'application/manifest+json',
        headers: http.NO_CACHE,
        body: JSON.stringify(pwa.manifest())
    };
};
