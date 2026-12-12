import type {Request, Response} from '@enonic-types/core';
import {render} from '/lib/thymeleaf';
import {apiUrl, getSiteUrl} from '/lib/xphoot/urls';
import {getGames} from '/cms/controllers/host/host';
import {assetUrls} from '/lib/xphoot/assets';
import {PAGE} from '/lib/xphoot/http';
import {pageModel} from '/lib/xphoot/pwa';
import {language, phrases} from '/lib/xphoot/i18n';
import {page} from '/lib/xphoot/csp';

const view = resolve('remote.html');

/**
 * Where a host starts and controls a game, on a phone or laptop: pick a quiz and a host PIN, then open
 * the big screen (the lobby) in a new tab, e.g. on the projector, which then shows no buttons. Or
 * control a running game with its game PIN and host PIN; the remote control link from the big screen
 * has the game PIN in its fragment.
 */
export const get = (req: Request): Response => {
    const lang = language(req);
    const t = phrases(lang, ['remote', 'host']);
    const config = {
        wsUrl: apiUrl('game-hub', {type: 'websocket'}),
        hostUrl: `${getSiteUrl()}/host`,
        games: getGames().map(({id, name}) => ({id, name})),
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
