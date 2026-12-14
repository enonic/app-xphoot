// Content Security Policy of the app's pages, set with XP's request-scoped CSP API.
//
// The pages have no inline scripts or styles, so everything may come only from the site itself, but for
// players' photos: images as data URLs.
// Only the host page plays music straight from the music services. Trusted Types are enforced too:
// the one URL a script is loaded from at run time, the service worker's, goes through the "xphoot"
// policy in assets/js/xphoot-pwa.js.

import type {Request} from '@enonic-types/core';
import {csp, CspSource} from '/lib/xp/portal';

const TRUSTED_TYPES_POLICY = 'xphoot';

// Song previews: Apple Music and Deezer
const MUSIC_HOSTS = ['https://audio-ssl.itunes.apple.com', 'https://*.dzcdn.net'];

/**
 * Sets the policy of a page. With music, the page may play song previews from the music services.
 * Content Studio shows pages in a frame, maybe from another host, so outside live mode any page
 * may frame them; live pages only the site itself.
 */
export const page = (req: Request | null | undefined, {music = false}: {music?: boolean} = {}) => {
    const {SELF} = CspSource;
    const policy = csp()
        .strict()
        .scriptSrc(SELF)
        .styleSrc(SELF)
        // players' photos come as data URLs (see avatars.ts)
        .imgSrc(SELF, CspSource.DATA)
        .fontSrc(SELF)
        // the game websocket: 'self' also covers ws: and wss: to the same host
        .connectSrc(SELF)
        .mediaSrc(SELF, ...(music ? MUSIC_HOSTS : []))
        .manifestSrc(SELF)
        .workerSrc(SELF)
        .formAction(SELF)
        .requireTrustedTypesForScript()
        .trustedTypes(TRUSTED_TYPES_POLICY);
    if (req?.mode && req.mode !== 'live') {
        policy.reset('frame-ancestors');
    } else {
        policy.override('frame-ancestors', SELF);
    }
    return policy;
};

/** The service worker only passes the site's own pages on. */
export const serviceWorker = () => csp().strict().connectSrc(CspSource.SELF);
