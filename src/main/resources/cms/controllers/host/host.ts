import type {Content, Request, Response} from '@enonic-types/core';
import {attachmentUrl} from '/lib/xp/portal';
import {query} from '/lib/xp/content';
import {render as renderTemplate} from '/lib/thymeleaf';
import {apiUrl, getSiteUrl} from '/lib/xphoot/urls';
import {assetUrls, logo} from '/lib/xphoot/assets';
import {PAGE} from '/lib/xphoot/http';
import {pageModel} from '/lib/xphoot/pwa';
import {language, phrases} from '/lib/xphoot/i18n';
import {page} from '/lib/xphoot/csp';
import {findScreen} from '/lib/xphoot/games';

/** The game content fields read here. */
interface GameData {
    soundtrack?: string;
}

const view = resolve('host.html');

/**
 * The host screen, shown on the big screen. ?game=<id> picks a game, ready to start. At
 * <host page>/<screen code>, the big screen link of a game started on a remote control, the page joins
 * that game.
 */
export const get = (req?: Request): Response => render(req?.params?.game, req, screenCode(req));

/** The code of a big screen link in the request's path, in lower case; undefined without one. */
const screenCode = (req?: Request) => /\/host\/([A-Za-z0-9]{8})$/.exec(req?.path ?? '')?.[1]?.toLowerCase();

/** The host screen, with the given game picked if there is one by that id, or joining the game of a big screen code. */
const render = (gameId: string | string[] | undefined, req?: Request, code?: string): Response => {
    const lang = language(req);
    const t = phrases(lang, ['host', 'shape']);
    const games = getGames();
    const config = {
        wsUrl: apiUrl('game-hub', {type: 'websocket'}),
        mediaUrl: apiUrl('media'),
        songUrl: apiUrl('song'),
        qrCodeUrl: apiUrl('qrcode'),
        remoteUrl: `${getSiteUrl()}/remote`,
        games,
        selectedGame: games.some((g) => g.id === gameId) ? gameId : '',
        ...(code ? {screen: findScreen(code)} : {}),
        lang,
        t
    };

    page(req, {music: true});

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: PAGE,
        body: renderTemplate(view, {
            pwa: pageModel(),
            lang,
            t,
            config: JSON.stringify(config),
            joinUrl: getSiteUrl().replace(/^[a-z]+:\/\//i, ''),
            remoteUrl: config.remoteUrl,
            assets: assetUrls({
                css: 'css/xphoot-host.css',
                logo: logo(),
                js: 'js/xphoot-host.js',
                common: 'js/xphoot-common.js',
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};

export {render, getGames};

const getGames = () => query<Content<GameData>>({
    start: 0,
    count: 1000,
    sort: 'modifiedTime DESC',
    contentTypes: [`${app.name}:game`]
}).hits.map(({_id, displayName, data}) => ({
    id: _id,
    name: displayName,
    musicUrl: data.soundtrack ? attachmentUrl({id: data.soundtrack}) : ''
}));
