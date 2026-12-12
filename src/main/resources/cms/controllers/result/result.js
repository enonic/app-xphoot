const portalLib = require('/lib/xp/portal');
const contentLib = require('/lib/xp/content');
const thymeleafLib = require('/lib/thymeleaf');
const assets = require('/lib/xphoot/assets');
const http = require('/lib/xphoot/http');
const pwa = require('/lib/xphoot/pwa');

const view = resolve('result.html');

/** A saved game's results: the players ranked by score. Equal scores share a place. */
exports.get = () => {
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

    return {
        contentType: 'text/html',
        headers: http.NO_CACHE,
        body: thymeleafLib.render(view, {
            pwa: pwa.pageModel(),
            title: game?.displayName || result.data.description || result.displayName,
            played: formatTime(result.createdTime),
            hasPlayed: !!formatTime(result.createdTime), // an empty string counts as true in a template
            playedIso: result.createdTime || '',
            players: ranked,
            hasPlayers: ranked.length > 0,
            count: `${ranked.length} player${ranked.length === 1 ? '' : 's'}`,
            assets: assets.assetUrls({
                css: 'css/xphoot-result.css',
                logo: assets.logo()
            })
        })
    };
};

/** Server time, e.g. "12 Dec 2026 18:30". */
const formatTime = (iso) => {
    const date = iso ? new Date(iso) : null;
    if (!date || isNaN(date)) {
        return '';
    }
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
