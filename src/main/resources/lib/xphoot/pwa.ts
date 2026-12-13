// What makes xpHoot an installable web app: the manifest and service worker URLs, and the icons.
// Both are served from the site's own path (see mappings in cms/site.yaml), so the service worker can
// cover the front page, the player page and the host page.

import {getSite, pageUrl} from '/lib/xp/portal';
import {assetUrls} from '/lib/xphoot/assets';

const THEME_COLOR = '#51a8fa';

/** Path of the site's front page, without a trailing slash ('' when the site is at the root). */
// only called while rendering the site's pages, so there is a site
const sitePath = () => pageUrl({path: getSite()!._path}).replace(/\/+$/, '');

/** Pages the app and its service worker cover: everything under the site. */
const scope = () => sitePath() || '/';

// All the same speech bubble from the logo: SVG where it is supported, PNG for the rest, and a
// single-colour shape for Android's themed icons
const icons = () => assetUrls({
    icon: 'img/icon.svg',
    icon192: 'img/icon-192.png',
    icon512: 'img/icon-512.png',
    monochrome: 'img/icon-monochrome.svg',
    touchIcon: 'img/apple-touch-icon.png'
});

/** For the page templates: <head> links and the service worker registration. */
export const pageModel = () => {
    const base = sitePath();
    const {icon, touchIcon} = icons();
    return {
        manifestUrl: `${base}/manifest.webmanifest`,
        swUrl: `${base}/sw.js`,
        swScope: scope(),
        icon,
        touchIcon,
        themeColor: THEME_COLOR
    };
};

/** The web app manifest. */
export const manifest = () => {
    const base = sitePath();
    const {icon, icon192, icon512, monochrome, touchIcon} = icons();
    // the shortcuts in the menu of the installed app's icon
    const shortcutIcons = [{src: icon192, type: 'image/png', sizes: '192x192'}];
    return {
        id: scope(),
        name: 'xpHoot',
        short_name: 'xpHoot',
        description: 'A live quiz game: join with your phone, or host a game on the big screen.',
        lang: 'en',
        start_url: scope(),
        scope: scope(),
        display: 'standalone',
        // a link to the app, e.g. from the QR code, goes to the window that is open, not to another one;
        // the page decides what to do with it (see xphoot-pwa)
        launch_handler: {client_mode: ['focus-existing', 'auto']},
        background_color: THEME_COLOR,
        theme_color: THEME_COLOR,
        icons: [
            {src: icon, type: 'image/svg+xml', sizes: 'any', purpose: 'any'},
            {src: icon, type: 'image/svg+xml', sizes: 'any', purpose: 'maskable'},
            {src: icon192, type: 'image/png', sizes: '192x192', purpose: 'any'},
            {src: icon512, type: 'image/png', sizes: '512x512', purpose: 'any'},
            {src: icon512, type: 'image/png', sizes: '512x512', purpose: 'maskable'},
            {src: monochrome, type: 'image/svg+xml', sizes: 'any', purpose: 'monochrome'},
            {src: touchIcon, type: 'image/png', sizes: '180x180', purpose: 'any'}
        ],
        // a photo shared to the installed app (Android): the join form, with it as the player's photo; the
        // service worker takes the upload (see assets/js/xphoot-sw.ts)
        share_target: {
            action: `${base}/player?share=photo`,
            method: 'POST',
            enctype: 'multipart/form-data',
            params: {files: [{name: 'photo', accept: ['image/*']}]}
        },
        shortcuts: [
            {name: 'Join a game', short_name: 'Join', url: `${base}/player`, icons: shortcutIcons},
            {name: 'Host a game', short_name: 'Host', url: `${base}/remote`, icons: shortcutIcons}
        ]
    };
};

export {scope};
