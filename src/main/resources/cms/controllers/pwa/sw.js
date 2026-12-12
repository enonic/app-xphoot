const ioLib = require('/lib/xp/io');
const pwa = require('/lib/xphoot/pwa');
const csp = require('/lib/xphoot/csp');

/**
 * The service worker, at <site>/sw.js. It is served from the site rather than with the other
 * assets, because a service worker only covers pages at or below its own path.
 * The source is assets/js/xphoot-sw.js.
 */
exports.get = () => {
    csp.serviceWorker();
    return {
        contentType: 'text/javascript',
        headers: {
            'Cache-Control': 'private, no-cache',
            // lets the worker also cover the front page, which is the site path itself
            'Service-Worker-Allowed': pwa.scope()
        },
        body: ioLib.readText(ioLib.getResource(resolve('/assets/js/xphoot-sw.js')).getStream())
    };
};
