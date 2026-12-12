import type {Content, Request, Response} from '@enonic-types/core';
import {attachmentUrl} from '/lib/xp/portal';
import {query} from '/lib/xp/content';
import {render as renderTemplate} from '/lib/thymeleaf';
import {apiUrl, getSiteUrl} from '/lib/xphoot/urls';
import {assetUrls, logo, sound} from '/lib/xphoot/assets';
import {christmas} from '/lib/xphoot/site';
import {PAGE} from '/lib/xphoot/http';
import {pageModel} from '/lib/xphoot/pwa';
import {language, phrases} from '/lib/xphoot/i18n';
import {page} from '/lib/xphoot/csp';
import {lobbyPin} from '/lib/xphoot/games';

/** The game content fields read here. */
interface GameData {
    soundtrack?: string;
}

const view = resolve('host.html');

// The lobby's QR code, in pixels: big enough to stay sharp on a large screen
const JOIN_QR_SIZE = 600;

/**
 * A big screen, e.g. on the projector: it shows a game, which the remote control runs. At
 * <host page>/<screen code> it shows the game of that code; without one it asks for the code. Any
 * number of big screens can show a game.
 */
export const GET = (req?: Request): Response => {
    const lang = language(req);
    const t = phrases(lang, ['host', 'shape']);
    const screen = screenCode(req) ?? '';
    const theme = christmas();
    const config = {
        wsUrl: apiUrl('game-hub', {type: 'websocket'}),
        mediaUrl: apiUrl('media'),
        songUrl: apiUrl('song'),
        qrCodeUrl: apiUrl('qrcode'),
        qrCodeSize: JOIN_QR_SIZE,
        // each quiz's music, by id
        music: Object.fromEntries(getGames().filter((g) => g.musicUrl).map((g) => [g.id, g.musicUrl])),
        // what the remote control's Play sound plays: sleigh bells with the Christmas theme, else cheers
        soundUrl: assetUrls({sound: sound(theme)}).sound,
        screen,
        lang,
        t
    };

    page(req, {music: true});

    // a big screen link to a game in its lobby: the QR code comes with the page, the largest thing on it,
    // rather than once the script has the game
    const pin = screen ? lobbyPin(screen) : null;
    const joinQr = pin ? apiUrl('qrcode', {params: {pin, size: String(JOIN_QR_SIZE)}}) : null;

    // never cached: a reload must get the asset URLs of the current build
    return {
        contentType: 'text/html',
        headers: PAGE,
        body: renderTemplate(view, {
            pwa: pageModel(),
            lang,
            t,
            config: JSON.stringify(config),
            // a big screen link: the game shows once the server has it, without the form for a code first
            showing: !!screen,
            joinQr,
            christmas: theme, // snow behind the game
            joinUrl: getSiteUrl().replace(/^[a-z]+:\/\//i, ''),
            remoteUrl: `${getSiteUrl()}/remote`,
            assets: assetUrls({
                css: 'css/xphoot-host.css',
                logo: logo(theme),
                js: 'js/xphoot-host.js',
                common: 'js/xphoot-common.js',
                pwa: 'js/xphoot-pwa.js'
            })
        })
    };
};

/** The code of a big screen link in the request's path, in lower case; undefined without one. */
const screenCode = (req?: Request) => /\/host\/([A-Za-z0-9]{8})$/.exec(req?.path ?? '')?.[1]?.toLowerCase();

export {getGames};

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
