const pwa = require('/lib/xphoot/pwa');
const http = require('/lib/xphoot/http');

/** The web app manifest, at <site>/manifest.webmanifest: makes xpHoot installable. */
exports.get = () => ({
    contentType: 'application/manifest+json',
    headers: http.NO_CACHE,
    body: JSON.stringify(pwa.manifest())
});
