import type {Response} from '@enonic-types/core';
import {getResource, readText} from '/lib/xp/io';
import {scope} from '/lib/xphoot/pwa';
import {serviceWorker} from '/lib/xphoot/csp';

/**
 * The service worker, at <site>/sw.js. It is served from the site rather than with the other
 * assets, because a service worker only covers pages at or below its own path.
 * The source is assets/js/xphoot-sw.js.
 */
export const GET = (): Response => {
    serviceWorker();
    return {
        contentType: 'text/javascript',
        headers: {
            'Cache-Control': 'private, no-cache',
            // lets the worker also cover the front page, which is the site path itself
            'Service-Worker-Allowed': scope()
        },
        body: readText(getResource(resolve('/assets/js/xphoot-sw.js')).getStream())
    };
};
