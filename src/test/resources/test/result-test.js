// The results page, rendered with the real Thymeleaf library, so the template itself is checked.
const t = require('/lib/xp/testing');
require('/test/i18n-mock.js');

const ok = (cond, name, detail) => t.assertTrue(!!cond, detail === undefined ? name : `${name} -> ${JSON.stringify(detail)}`);

let content;
const cspMock = require('/test/csp-mock.js');
t.mock('/lib/xp/portal.js', {
    ...cspMock.portal,
    getContent: () => content,
    getSite: () => ({_path: '/xphoot'}),
    getSiteConfig: () => ({}), // the standard theme
    pageUrl: ({path}) => path
});
t.mock('/lib/xp/content.js', {
    get: ({key}) => (key === 'g1' ? {_id: 'g1', displayName: 'Nerd <quiz>'} : null)
});
t.mock('/lib/enonic/asset/index.js', {
    assetUrl: ({path}) => `/_/asset/fp/${path}`
});

const render = () => require('/cms/controllers/result/result.js').GET({}).body;
const rows = (html) => [...html.matchAll(/<tr(?: class="([^"]*)")?>\s*<td class="place">(\d+)<\/td>\s*<th class="nick" scope="row">([^<]*)<\/th>\s*<td class="score">(\d+)<\/td>/g)]
    .map(([, cls = '', place, nick, score]) => `${place}|${nick}|${score}|${cls}`);

exports.testResultsPage = () => {
    content = {
        _id: 'r1', displayName: 'Nerd quiz 2026-12-12 18:30', createdTime: '2026-12-12T18:30:05Z',
        data: {game: 'g1', players: [
            {nick: 'bob', score: 900}, {nick: 'alice', score: 1850}, {nick: '<carol>', score: 900}, {nick: 'dave', score: 0},
            {nick: 'eve', score: 10}
        ]}
    };
    const html = render();
    ok(cspMock.take().startsWith("default-src 'none'; base-uri 'none'; frame-ancestors 'self'; script-src 'self'"), 'strict CSP');
    ok(html.includes('<html lang="en">') && html.includes('<title>Results: Nerd &lt;quiz&gt; – xpHoot</title>'), 'English page title', html);
    ok(html.includes('<h1>Nerd &lt;quiz&gt;</h1>'), 'the game name is the heading, escaped', html);
    ok(html.includes('5 players'), 'the number of players', html);
    ok(/<time datetime="2026-12-12T18:30:05Z">\d+ Dec 2026 \d\d:\d\d<\/time>/.test(html), 'when it was played', html);
    const ranked = rows(html);
    ok(JSON.stringify(ranked) === JSON.stringify([
        '1|alice|1850|top place-1', '2|bob|900|top place-2', '2|&lt;carol&gt;|900|top place-2', '4|eve|10|', '5|dave|0|'
    ]), 'players by score; equal scores share a place, nicks escaped', ranked);
    ok(html.includes('/_/asset/fp/css/xphoot-result.css'), 'its stylesheet', html);

    content = {_id: 'r2', displayName: 'Old result', data: {description: 'Old game', players: {nick: 'solo', score: 12.4}}};
    const single = render();
    ok(single.includes('<h1>Old game</h1>') && single.includes('1 player<'), 'one player, no game: the description', single);
    ok(JSON.stringify(rows(single)) === '["1|solo|12|top place-1"]', 'a single player is a list too', rows(single));
    ok(!single.includes('<time') && !single.includes('·'), 'no time when not known', single);

    const norwegian = require('/cms/controllers/result/result.js').GET({headers: {'Accept-Language': 'nb-NO'}}).body;
    ok(norwegian.includes('<html lang="no">') && norwegian.includes('<span>1 spiller</span>') && norwegian.includes('>Plass</th>'),
        'in Norwegian for a Norwegian browser', norwegian);

    content = {_id: 'r3', displayName: 'Empty', data: {}};
    ok(render().includes('Nobody played this game.'), 'no players');
};
