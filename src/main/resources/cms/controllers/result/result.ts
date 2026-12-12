import type {Content, Request, Response} from '@enonic-types/core';
import {getContent} from '/lib/xp/portal';
import {get as getContentByKey} from '/lib/xp/content';
import {render} from '/lib/thymeleaf';
import {assetUrls, logo} from '/lib/xphoot/assets';
import {christmas} from '/lib/xphoot/site';
import {PAGE} from '/lib/xphoot/http';
import {pageModel} from '/lib/xphoot/pwa';
import {format, language, phrases} from '/lib/xphoot/i18n';
import {page} from '/lib/xphoot/csp';

/** A gameResult's data (cms/content-types/gameResult): one player comes as an object, more as a list. */
interface GameResultData {
    description?: string;
    game?: string;
    players?: PlayerData | PlayerData[];
}

interface PlayerData {
    nick?: string;
    score?: number;
}

/** The phrases this page reads itself (i18n/phrases*.properties). */
type ResultPhrases = {
    result: {
        title: string;
        months: string;
        players: {one: string; other: string};
    };
};

const view = resolve('result.html');

/** A saved game's results: the players ranked by score. Equal scores share a place. */
export const GET = (req: Request): Response => {
    const lang = language(req);
    const t = phrases(lang, ['result']) as ResultPhrases;
    const result = getContent<Content<GameResultData>>()!; // this controller is mapped to gameResult contents
    const game = result.data.game ? getContentByKey({key: result.data.game}) : null;
    const players = ([] as PlayerData[]).concat(result.data.players ?? [])
        .map(({nick, score}) => ({nick: String(nick ?? ''), score: Math.round(Number(score) || 0)}))
        .sort((a, b) => b.score - a.score);
    const ranked = players.map((player) => {
        const place = players.filter((other) => other.score > player.score).length + 1;
        // strings: numbers reach the template as Java doubles, e.g. 12.0
        return {nick: player.nick, score: String(player.score), place: String(place), className: place <= 3 ? `top place-${place}` : ''};
    });

    const title = game?.displayName || result.data.description || result.displayName;
    const played = formatTime(result.createdTime, t.result.months.split(','));

    page(req);

    return {
        contentType: 'text/html',
        headers: PAGE,
        body: render(view, {
            pwa: pageModel(),
            lang,
            t,
            title,
            pageTitle: format(t.result.title, title),
            played,
            hasPlayed: !!played, // an empty string counts as true in a template
            playedIso: result.createdTime || '',
            players: ranked,
            hasPlayers: ranked.length > 0,
            count: format(ranked.length === 1 ? t.result.players.one : t.result.players.other, ranked.length),
            assets: assetUrls({
                css: 'css/xphoot-result.css',
                logo: logo(christmas())
            })
        })
    };
};

/** Server time, e.g. "12 Dec 2026 18:30". */
const formatTime = (iso: string | undefined, months: string[]) => {
    const date = iso ? new Date(iso) : null;
    if (!date || isNaN(date.getTime())) {
        return '';
    }
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
