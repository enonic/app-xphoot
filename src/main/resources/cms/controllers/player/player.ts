import type {Request, Response} from '@enonic-types/core';
import {render} from '/lib/thymeleaf';
import {apiUrl} from '/lib/xphoot/urls';
import {assetUrls, logo} from '/lib/xphoot/assets';
import {christmas} from '/lib/xphoot/site';
import {PAGE} from '/lib/xphoot/http';
import {pageModel} from '/lib/xphoot/pwa';
import {language, phrases} from '/lib/xphoot/i18n';
import {page} from '/lib/xphoot/csp';

const view = resolve('player.html');
const COLOURS_COOKIE = 'xphoot-colours';

/** The player screen, used on phones. */
export const GET = (req: Request): Response => {
    const lang = language(req);
    const t = phrases(lang, ['player', 'shape']);
    const config = {
        wsUrl: apiUrl('game-hub', {type: 'websocket'}),
        lang,
        t
    };

    page(req);
    const theme = christmas();
    // Light or Dark, if the player picked one on this phone (see the Colours buttons); else it follows the phone
    const picked = req.cookies?.[COLOURS_COOKIE];
    const colours = picked === 'light' || picked === 'dark' ? picked : null;

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: PAGE,
        body: render(view, {
            pwa: pageModel(),
            lang,
            t,
            config: JSON.stringify(config),
            christmas: theme, // snow behind the game
            colours,
            assets: assetUrls({
                css: 'css/xphoot-player.css',
                logo: logo(theme),
                js: 'js/xphoot-player.js',
                common: 'js/xphoot-common.js',
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};

/**
 * A photo shared to the installed app goes to the service worker (share_target in the manifest). Without
 * one, e.g. before it has started, the upload comes here: the join form opens, without the photo.
 */
export const POST = (req: Request): Response => ({
    status: 303,
    headers: {...PAGE, Location: req.path}
});
