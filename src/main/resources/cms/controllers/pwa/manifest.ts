import type {Response} from '@enonic-types/core';
import {manifest} from '/lib/xphoot/pwa';
import {NO_CACHE} from '/lib/xphoot/http';

/** The web app manifest, at <site>/manifest.webmanifest: makes xpHoot installable. */
export const get = (): Response => ({
    contentType: 'application/manifest+json',
    headers: NO_CACHE,
    body: JSON.stringify(manifest())
});
