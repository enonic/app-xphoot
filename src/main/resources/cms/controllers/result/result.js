const portalLib = require('/lib/xp/portal');
const contentLib = require('/lib/xp/content');
const thymeleafLib = require('/lib/thymeleaf');
const assets = require('/lib/xphoot/assets');
const http = require('/lib/xphoot/http');
const pwa = require('/lib/xphoot/pwa');
const i18n = require('/lib/xphoot/i18n');
const csp = require('/lib/xphoot/csp');

const view = resolve('result.html');

/** A saved game's results: the players ranked by score. Equal scores share a place. */
exports.get = (req) => {
    const lang = i18n.language(req);
    const t = i18n.phrases(lang, ['result']);
    const result = portalLib.getContent();
    const game = result.data.game ? contentLib.get({key: result.data.game}) : null;
    const players = [].concat(result.data.players ?? [])
        .map(({nick, score}) => ({nick: String(nick ?? ''), score: Math.round(Number(score) || 0)}))
        .sort((a, b) => b.score - a.score);
    const ranked = players.map((player) => {
        const place = players.filter((other) => other.score > player.score).length + 1;
        // strings: numbers reach the template as Java doubles, e.g. 12.0
        return {nick: player.nick, score: String(player.score), place: String(place), className: place <= 3 ? `top place-${place}` : ''};
    });

    const title = game?.displayName || result.data.description || result.displayName;
    const played = formatTime(result.createdTime, t.result.months.split(','));

    csp.page(req);

    return {
        contentType: 'text/html',
        headers: http.PAGE,
        body: thymeleafLib.render(view, {
            pwa: pwa.pageModel(),
            lang,
            t,
            title,
            pageTitle: i18n.format(t.result.title, title),
            played,
            hasPlayed: !!played, // an empty string counts as true in a template
            playedIso: result.createdTime || '',
            players: ranked,
            hasPlayers: ranked.length > 0,
            count: i18n.format(ranked.length === 1 ? t.result.players.one : t.result.players.other, ranked.length),
            assets: assets.assetUrls({
                css: 'css/xphoot-result.css',
                logo: assets.logo()
            })
        })
    };
};

/** Server time, e.g. "12 Dec 2026 18:30". */
const formatTime = (iso, months) => {
    const date = iso ? new Date(iso) : null;
    if (!date || isNaN(date)) {
        return '';
    }
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
