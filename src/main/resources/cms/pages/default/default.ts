import type {Request, Response} from '@enonic-types/core';
import {getSite, pageUrl} from '/lib/xp/portal';
import {render} from '/lib/thymeleaf';
import {assetUrls, logo} from '/lib/xphoot/assets';
import {christmas} from '/lib/xphoot/site';
import {PAGE} from '/lib/xphoot/http';
import {pageModel} from '/lib/xphoot/pwa';
import {language, phrases} from '/lib/xphoot/i18n';
import {page} from '/lib/xphoot/csp';

const view = resolve('default.html');

/** The site's front page: join a game, or host one. */
export const GET = (req: Request): Response => {
    const lang = language(req);
    const theme = christmas();
    const sitePath = getSite()!._path; // the site's own page

    page(req);

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: PAGE,
        body: render(view, {
            pwa: pageModel(),
            lang,
            t: phrases(lang, ['front']),
            // snow falls on the front page
            christmas: theme,
            // hosts start on the remote control, which opens the big screen
            hostUrl: pageUrl({path: `${sitePath}/remote`}),
            playerUrl: pageUrl({path: `${sitePath}/player`}),
            // a big screen, e.g. one more for a running game: it asks for the screen code
            screenUrl: pageUrl({path: `${sitePath}/host`}),
            assets: assetUrls({
                css: 'css/main.css',
                logo: logo(theme),
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};
