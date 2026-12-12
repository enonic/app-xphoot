import type {Request, Response} from '@enonic-types/core';
import {render as renderTemplate} from '/lib/thymeleaf';
import {apiUrl, getSiteUrl} from '/lib/xphoot/urls';
import {getGames} from '/cms/controllers/host/host';
import {assetUrls, seasonSound} from '/lib/xphoot/assets';
import {PAGE} from '/lib/xphoot/http';
import {pageModel} from '/lib/xphoot/pwa';
import {language, phrases} from '/lib/xphoot/i18n';
import {page} from '/lib/xphoot/csp';

const view = resolve('remote.html');

/**
 * The remote control, where the host starts and runs a game, on a phone or laptop: pick a quiz and a
 * host PIN, then open big screens to show it, e.g. on the projector. Or take over a running game with
 * its game PIN and host PIN. ?game=<id> picks a quiz, ready to start.
 */
export const GET = (req: Request): Response => render(req.params?.game, req);

/** The remote control, with the given quiz picked if there is one by that id. */
export const render = (gameId: string | string[] | undefined, req: Request): Response => {
    const lang = language(req);
    const t = phrases(lang, ['remote', 'host']);
    const games = getGames().map(({id, name}) => ({id, name}));
    const config = {
        wsUrl: apiUrl('game-hub', {type: 'websocket'}),
        hostUrl: `${getSiteUrl()}/host`,
        games,
        selectedGame: games.some((g) => g.id === gameId) ? gameId : '',
        // what the sound button plays on the big screens: sleigh bells through December, else cheers
        sound: seasonSound(),
        lang,
        t
    };

    page(req);

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: PAGE,
        body: renderTemplate(view, {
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
