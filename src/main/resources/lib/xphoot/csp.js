// Content Security Policy of the app's pages, set with XP's request-scoped CSP API.
//
// The pages have no inline scripts or styles, so everything may come only from the site itself.
// Only the host page plays music straight from the music services. Trusted Types are enforced too:
// the one URL a script is loaded from at run time, the service worker's, goes through the "xphoot"
// policy in assets/js/xphoot-pwa.js.

const portalLib = require('/lib/xp/portal');

const TRUSTED_TYPES_POLICY = 'xphoot';

// Song previews: Apple Music, and Spotify for games that still have Spotify tracks
const MUSIC_HOSTS = ['https://audio-ssl.itunes.apple.com', 'https://p.scdn.co'];

/**
 * Sets the policy of a page. With music, the page may play song previews from the music services.
 * Content Studio shows pages in a frame, maybe from another host, so outside live mode any page
 * may frame them; live pages only the site itself.
 */
exports.page = (req, {music = false} = {}) => {
    const {SELF} = portalLib.CspSource;
    const csp = portalLib.csp()
        .strict()
        .scriptSrc(SELF)
        .styleSrc(SELF)
        .imgSrc(SELF)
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
        csp.reset('frame-ancestors');
    } else {
        csp.override('frame-ancestors', SELF);
    }
    return csp;
};

/** The service worker only passes the site's own pages on. */
exports.serviceWorker = () => portalLib.csp().strict().connectSrc(portalLib.CspSource.SELF);
