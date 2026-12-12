import type {Request, Response} from '@enonic-types/core';
import {render} from '/lib/thymeleaf';
import {apiUrl} from '/lib/xphoot/urls';
import {assetUrls} from '/lib/xphoot/assets';
import {PAGE} from '/lib/xphoot/http';
import {pageModel} from '/lib/xphoot/pwa';
import {getSiteConfig} from '/lib/xphoot/site';
import {language, phrases} from '/lib/xphoot/i18n';
import {page} from '/lib/xphoot/csp';

const view = resolve('remote.html');

/**
 * The remote control of a game, on the host's phone: the big screen then shows no buttons. The game
 * PIN and the host key come in the link's fragment, from the host screen.
 */
export const get = (req: Request): Response => {
    const lang = language(req);
    const t = phrases(lang, ['remote', 'host']);
    const config = {
        wsUrl: apiUrl('game-hub', {type: 'websocket'}),
        hostPinRequired: !!getSiteConfig()?.hostPin,
        lang,
        t
    };

    page(req);

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: PAGE,
        body: render(view, {
            pwa: pageModel(),
            lang,
            t,
            config: JSON.stringify(config),
            assets: assetUrls({
                css: 'css/xphoot-remote.css',
                js: 'js/xphoot-remote.js',
                common: 'js/xphoot-common.js',
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};
