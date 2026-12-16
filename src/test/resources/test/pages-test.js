const {drain, fixtures, state, ok} = require('/test/mocks.js');

const render = (controller) => JSON.parse(require(controller).GET({}).body);

exports.testHostPage = () => {
    state.portalSite = fixtures.site;
    const res = require('/cms/controllers/host/host.js').GET({});
    const {model} = JSON.parse(res.body);
    const config = JSON.parse(model.config);
    ok(res.headers['Cache-Control'] === 'private, no-cache', 'host page is revalidated', res.headers);
    ok(config.wsUrl === 'ws://quiz.example.com/site/xphoot/_/com.enonic.app.xphoot:game-hub', 'host config has the websocket url', config);
    ok(config.songUrl === '/site/xphoot/_/com.enonic.app.xphoot:song', 'host config has the song url', config);
    ok(JSON.stringify(config.music) === '{"g1":"/att/snd1"}', 'host config has the music of the quizzes that have some', config.music);
    ok(config.screen === '' && !('games' in config), 'and asks for the screen code of the game to show', config);
    ok(model.joinUrl === 'quiz.example.com/site', 'host join url without protocol', model.joinUrl);
    ok(model.assets.js === '/_/asset/fp/js/xphoot-host.js', 'host assets via lib-asset', model.assets);
    ok(model.remoteUrl === 'https://quiz.example.com/site/host', 'the host page links to the remote control, on the site\'s Base URL', model.remoteUrl);
    ok(drain().some((c) => c.portal === 'portalScope' && c.params.key === 's1'), 'the Base URL of this site');

    // without a Base URL: the site's address on the request, with the site's own path
    state.siteBaseUrl = null;
    try {
        const local = JSON.parse(require('/cms/controllers/host/host.js').GET({}).body).model;
        ok(local.remoteUrl === 'http://xp.local:8080/site/xphoot/master/xphoot/host' && local.joinUrl === 'xp.local:8080/site/xphoot/master/xphoot',
            'without a Base URL, links are on the address of the request', local);
        const qr = require('/apis/qrcode/qrcode.js').GET({params: {pin: '12345'}});
        ok(qr.body.startsWith('QR[http://xp.local:8080/site/xphoot/master/xphoot/player?pin=12345'), 'and so is the QR code', qr.body);
    } finally {
        state.siteBaseUrl = 'https://quiz.example.com/site';
    }
    drain();
};

exports.testPlayerAndFrontPage = () => {
    state.portalSite = fixtures.site;
    const res = require('/cms/controllers/player/player.js').GET({});
    ok(res.headers['Cache-Control'] === 'private, no-cache', 'player page is revalidated', res.headers);
    const {model} = JSON.parse(res.body);
    ok(Object.keys(JSON.parse(model.config)).join() === 'wsUrl,lang,t', 'player config: the websocket url and the text', model);
    ok(model.colours === null, 'the colours follow the phone, unless the player picked some', model.colours);
    const colours = (cookies) => JSON.parse(require('/cms/controllers/player/player.js').GET({cookies}).body).model.colours;
    ok(colours({'xphoot-colours': 'dark'}) === 'dark' && colours({'xphoot-colours': 'light'}) === 'light',
       'the colours picked on the phone come with the page, without a flash of the others');
    ok(colours({'xphoot-colours': '"><script>'}) === null, 'nothing else', colours({'xphoot-colours': '"><script>'}));
    const shared = require('/cms/controllers/player/player.js').POST({path: '/xphoot/player'});
    ok(shared.status === 303 && shared.headers.Location === '/xphoot/player', 'a share with no service worker to take it opens the join form', shared);
    const front = require('/cms/pages/default/default.js').GET({});
    ok(front.headers['Cache-Control'] === 'private, no-cache', 'front page is revalidated');
    const page = JSON.parse(front.body).model;
    ok(page.hostUrl === '/xphoot/host' && page.playerUrl === '/xphoot/player', 'front page links: hosts start on the remote control', page);
    ok(page.screenUrl === '/xphoot/screen', 'and a big screen shows a game by its screen code', page);
};

exports.testInstallableApp = () => {
    state.portalSite = fixtures.site;
    const mf = require('/cms/controllers/pwa/manifest.js').GET({});
    const manifest = JSON.parse(mf.body);
    ok(mf.contentType === 'application/manifest+json' && mf.headers['Cache-Control'] === 'private, no-cache', 'manifest type and cache rule', mf);
    ok(manifest.scope === '/xphoot' && manifest.start_url === '/xphoot' && manifest.id === '/xphoot', 'manifest covers the site', manifest);
    ok(manifest.display === 'standalone' && manifest.name === 'xpHoot' && manifest.theme_color === '#51a8fa'
       && manifest.background_color === '#51a8fa', 'manifest is standalone with name and colours', manifest);
    ok(manifest.icons.map((i) => `${i.src.replace('/_/asset/fp/img/', '')} ${i.sizes} ${i.purpose}`).join() === [
        'icon.svg any any', 'icon.svg any maskable', 'icon-192.png 192x192 any', 'icon-512.png 512x512 any',
        'icon-512.png 512x512 maskable', 'icon-monochrome.svg any monochrome', 'apple-touch-icon.png 180x180 any'
    ].join(), 'manifest icons come from lib-asset, for every use', manifest.icons);
    ok(manifest.shortcuts.every((s) => s.icons[0].src === '/_/asset/fp/img/icon-192.png'), 'shortcuts have the icon too', manifest.shortcuts);
    ok(manifest.shortcuts.map((s) => s.url).join() === '/xphoot/player,/xphoot/host', 'manifest shortcuts to join and host', manifest.shortcuts);
    ok(manifest.launch_handler.client_mode.join() === 'focus-existing,auto', 'a link to the app goes to the window that is open', manifest);
    ok(manifest.share_target.action === '/xphoot/player?share=photo' && manifest.share_target.method === 'POST'
       && manifest.share_target.enctype === 'multipart/form-data' && manifest.share_target.params.files[0].name === 'photo',
       'a photo shared to the app opens the join form', manifest.share_target);

    const sw = require('/cms/controllers/pwa/sw.js').GET({});
    ok(sw.contentType === 'text/javascript' && sw.headers['Cache-Control'] === 'private, no-cache', 'service worker is javascript, revalidated', sw.headers);
    ok(sw.headers['Service-Worker-Allowed'] === '/xphoot', 'service worker may cover the front page', sw.headers);
    ok(/addEventListener\(["']fetch["']/.test(sw.body), 'service worker source is served', sw.body.length);
    // pages and files are never cached: the one store is for a photo shared to the app, on its way to the join form
    ok((sw.body.match(/caches\./g) || []).length === 1 && sw.body.includes('xphoot-share') && !sw.body.includes('caches.match'),
        'service worker caches nothing but a shared photo', sw.body.length);
    const pwa = render('/cms/controllers/player/player.js').model.pwa;
    ok(pwa.manifestUrl === '/xphoot/manifest.webmanifest' && pwa.swUrl === '/xphoot/sw.js' && pwa.swScope === '/xphoot'
       && pwa.touchIcon === '/_/asset/fp/img/apple-touch-icon.png', 'pages link manifest and worker', pwa);

    state.portalSite = {_id: 's1', _path: '/', type: 'portal:site'};
    const root = render('/cms/controllers/pwa/manifest.js');
    ok(root.scope === '/' && root.shortcuts[0].url === '/player', 'site at the root: scope /', root);
    state.portalSite = fixtures.site;
};

exports.testTheme = () => {
    state.portalSite = fixtures.site;
    const saved = fixtures.siteConfig;
    const front = () => JSON.parse(require('/cms/pages/default/default.js').GET({}).body).model;
    const hostModel = () => JSON.parse(require('/cms/controllers/host/host.js').GET({}).body).model;
    const playerModel = () => JSON.parse(require('/cms/controllers/player/player.js').GET({}).body).model;
    const host = () => JSON.parse(hostModel().config);
    try {
        let page = front();
        ok(!page.christmas && page.assets.logo.endsWith('/img/logo.svg'), 'the standard theme by default: the plain logo, no snow', page);
        ok(host().soundUrl.endsWith('/audio/cheers.mp3'), 'and cheers for Play sound', host());
        ok(!hostModel().christmas, 'no snow on the big screen', hostModel());
        ok(!playerModel().christmas, 'nor on the phones', playerModel());
        fixtures.siteConfig = {...saved, theme: 'christmas'};
        page = front();
        ok(page.christmas && page.assets.logo.endsWith('/img/logo-christmas.svg'), 'the Christmas theme of the site: the Christmas logo and snow', page);
        ok(host().soundUrl.endsWith('/audio/bells.mp3'), 'and sleigh bells for Play sound', host());
        ok(hostModel().christmas === true, 'and snow on the big screen', hostModel());
        ok(playerModel().christmas === true && playerModel().assets.logo.endsWith('/img/logo-christmas.svg'),
           'and on the phones, with the Christmas logo', playerModel());
    } finally {
        fixtures.siteConfig = saved;
    }
    drain();
};

exports.testGamePreview = () => {
    state.portalSite = fixtures.site;
    const config = (res) => JSON.parse(JSON.parse(res.body).model.config);
    const remote = require('/cms/controllers/remote/remote.js');
    ok(config(remote.GET({params: {game: 'g1'}})).selectedGame === 'g1', '?game= picks that quiz on the remote control');
    ok(config(remote.GET({params: {game: 'nope'}})).selectedGame === '', 'an unknown quiz is not picked');
    ok(config(remote.GET({params: {}})).selectedGame === '', 'no quiz picked by default');

    // the page of a game on the live site
    state.portalContent = fixtures.content.g1;
    const game = require('/cms/controllers/game/game.js');
    for (const mode of [undefined, 'live']) {
        const res = game.GET({mode});
        ok(config(res).selectedGame === 'g1' && JSON.parse(res.body).view.includes('remote.html'), 'a live game shows the remote control with it picked', res);
    }

    // in Content Studio: the quiz itself, never the remote control, which would start or take over games
    fixtures.content.a2 = {_id: 'a2', type: 'media:audio', displayName: 'beep.mp3'};
    state.portalContent = {
        _id: 'g3', type: 'com.enonic.app.xphoot:game', displayName: 'Mixed quiz',
        data: {
            soundtrack: 'a1', soundtrackAuthor: 'bensound.com',
            questions: [
                {question: 'Which computer?', image: 'img1', red: 'Amiga', blue: 'Atari', green: 'C64', yellow: 'Spectrum', answer: 'green', time: 30},
                {question: 'Which song?', image: 'svg1', audio: {deezerId: '3135556'}, red: 'A', blue: 'B', answer: 'red'},
                {question: 'Which silence?', audio: {audioId: 'a1'}, red: 'A', blue: 'B', answer: 'red'},
                {question: 'Which sound?', image: 'nope', audio: {audioId: 'a2'}, red: 'A', blue: 'B', answer: 'blue'}
            ]
        }
    };
    for (const mode of ['preview', 'inline', 'edit']) {
        const {view, model} = JSON.parse(game.GET({mode}).body);
        ok(view.includes('game.html') && model.title === 'Mixed quiz' && model.count === '4 questions', `${mode}: the quiz`, model);
    }
    const {model} = JSON.parse(game.GET({mode: 'preview'}).body);
    const [q1, q2, silent, q3] = model.questions;
    ok(q1.number === '1' && q1.text === 'Which computer?' && q1.time === '30 seconds' && q1.sound === '', 'question details', q1);
    ok(q1.answers.map((a) => `${a.colour}:${a.shape}:${a.text}:${a.correct}`).join() ===
       'red:Circle:Amiga:false,blue:Square:Atari:false,green:Triangle:C64:true,yellow:Star:Spectrum:false', 'answers with the right one', q1.answers);
    ok(q1.image.url === '/img/img1/width(1280)' && q1.image.width === '1280' && q1.image.height === '720', 'a large image is scaled to the page', q1.image);
    ok(q2.image.url === '/img/svg1/full' && q2.image.width === null && q2.time === '20 seconds', 'a vector image as it is; the default time', q2);
    ok(q2.sound === 'Song from Deezer' && q2.answers.length === 2, 'a song and two answers', q2);
    ok(q3.image === null && q3.sound === 'Sound: beep.mp3', 'a missing image is left out; an audio file', q3);
    ok(silent.image === null && silent.sound === '', 'an audio file without a name is not told', silent);
    ok(model.hasMusic && model.music === 'Game music: bensound.com', 'the game music: its author when the file has no name', model.music);
    ok(q1.hasSound === false && q2.hasSound === true, 'whether a question plays something', q1);

    const no = JSON.parse(game.GET({mode: 'preview', headers: {'Accept-Language': 'nb'}}).body).model;
    ok(no.count === '4 spørsmål' && no.questions[0].time === '30 sekunder' && no.lang === 'no', 'in Norwegian', no);

    delete fixtures.content.a2;
    state.portalContent = null;
    drain();
};

exports.testSiteMountsEveryApi = () => {
    const ioLib = require('/lib/xp/io');
    const read = (path) => {
        const resource = ioLib.getResource(path);
        return resource.exists() ? ioLib.readText(resource.getStream()) : null;
    };
    const site = read('/cms/site.yaml');
    // APIs the pages call (see urls.apiUrl): XP only serves them on the site when site.yaml lists them
    for (const api of ['game-hub', 'media', 'song', 'qrcode']) {
        ok(read(`/apis/${api}/${api}.yaml`) !== null, `API ${api} exists`);
        ok(site.includes(`  - "${api}"\n`), `site.yaml mounts the ${api} API`, site);
    }
    ok(site.includes("match: \"type:'com.enonic.app.xphoot:game'\""), 'games have a page');
    ok(site.includes("match: \"type:'com.enonic.app.xphoot:gameResult'\""), 'results have a page');
};

exports.testLanguages = () => {
    const {readPhrases} = require('/test/i18n-mock.js');
    const en = readPhrases('/i18n/phrases.properties');
    const no = readPhrases('/i18n/phrases_no.properties');
    ok(Object.keys(en).length > 50, 'English phrases', Object.keys(en).length);
    ok(JSON.stringify(Object.keys(en).sort()) === JSON.stringify(Object.keys(no).sort()), 'Norwegian has the same keys',
        Object.keys(en).filter((k) => !(k in no)).concat(Object.keys(no).filter((k) => !(k in en))));
    ok(Object.values({...en, ...no}).every((v) => v.trim()), 'no empty phrases');

    const i18n = require('/lib/xphoot/i18n.js');
    const lang = (header) => i18n.language({headers: {'Accept-Language': header}});
    ok(lang('nb-NO,nb;q=0.9,en;q=0.8') === 'no', 'nb is Norwegian');
    ok(lang('nn') === 'no' && lang('no') === 'no', 'nn and no too');
    ok(lang('en-GB,nb;q=0.8') === 'en', 'English first stays English');
    ok(lang('de,nb;q=0.5') === 'no', 'the first language the app has wins');
    ok(lang('en;q=0.3,nb;q=0.9') === 'no', 'by weight, not by order');
    ok(lang('de') === 'en' && lang('') === 'en' && i18n.language({}) === 'en', 'English otherwise');
    ok(i18n.language({headers: {'accept-language': 'nb'}}) === 'no', 'header name in any case');
    ok(i18n.format('{0} of {1}', 2, 3) === '2 of 3' && i18n.format('{0} {2}', 'a') === 'a {2}', 'format');

    state.portalSite = fixtures.site;
    const player = JSON.parse(require('/cms/controllers/player/player.js').GET({headers: {'Accept-Language': 'nb'}}).body).model;
    ok(player.lang === 'no' && player.t.player.join === 'Bli med' && player.t.shape.red === 'Sirkel', 'player page in Norwegian', player.t);
    ok(!('host' in player.t), 'only the sections the page uses', Object.keys(player.t));
    const config = JSON.parse(player.config);
    ok(config.lang === 'no' && config.t.player.score.other === '{0} poeng', "the page's script gets the phrases too", config.t.player.score);
    const res = require('/cms/controllers/host/host.js').GET({headers: {}});
    ok(JSON.parse(res.body).model.t.host.getReady === 'Get ready!' && res.headers.Vary === 'Accept-Language', 'host page in English, varying by language', res.headers);
    drain();
};

exports.testContentSecurityPolicy = () => {
    const {take} = require('/test/csp-mock.js');
    const directives = (header) => Object.fromEntries(header.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1).join(' ')]));
    state.portalSite = fixtures.site;
    take();

    require('/cms/controllers/host/host.js').GET({mode: 'live'});
    const host = directives(take());
    ok(host['default-src'] === "'none'" && host['base-uri'] === "'none'" && host['object-src'] === undefined,
        'strict baseline: everything not allowed is denied', host);
    ok(['script-src', 'style-src', 'font-src', 'connect-src', 'manifest-src', 'worker-src', 'form-action']
        .every((d) => host[d] === "'self'"), 'only the site itself, no inline code', host);
    ok(host['img-src'] === "'self' data:", 'images from the site, and players\' photos as data URLs', host);
    ok(host['media-src'] === "'self' https://audio-ssl.itunes.apple.com https://*.dzcdn.net", 'the host plays song previews', host);
    ok(host['frame-ancestors'] === "'self'", 'live pages are framed only by the site', host);
    ok(host['require-trusted-types-for'] === "'script'" && host['trusted-types'] === 'xphoot', 'trusted types', host);

    require('/cms/controllers/player/player.js').GET({mode: 'live'});
    ok(directives(take())['media-src'] === "'self'", 'players play nothing from elsewhere');
    require('/cms/pages/default/default.js').GET({});
    ok(directives(take())['script-src'] === "'self'", 'the front page has the policy too');

    state.portalContent = fixtures.content.g1;
    require('/cms/controllers/game/game.js').GET({mode: 'preview'});
    const preview = directives(take());
    ok(preview['frame-ancestors'] === undefined && preview['script-src'] === "'self'", 'Content Studio may frame previews', preview);

    require('/cms/controllers/pwa/sw.js').GET({});
    ok(take() === "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; connect-src 'self'", 'the worker only passes pages on');
    require('/cms/controllers/pwa/manifest.js').GET({});
    ok(take() === '', 'the manifest is no page');
    state.portalContent = null;
};

exports.testHostLinkPanel = () => {
    const panel = (params, headers = {}) => require('/admin/extensions/host/host.js').GET({params, headers});
    const res = panel({contentId: 'g1', repository: 'com.enonic.cms.xphoot', branch: 'draft'});
    ok(res.contentType === 'text/html' && res.body.includes('href="https://quiz.example.com/site/host?game=g1"')
        && res.body.includes('Host this quiz'), 'a quiz gets the link that hosts it, on the public site address', res.body);
    ok(!res.body.includes('Publish the quiz first'), 'a published quiz needs nothing more', res.body);
    ok(drain().some((c) => c.portal === 'portalScope' && c.params.key === 's1' && c.params.project === 'xphoot' && c.params.branch === 'master'),
        'the Base URL of the published site');

    state.siteBaseUrl = null;
    try {
        const local = panel({contentId: 'g1', repository: 'com.enonic.cms.xphoot'}, {'Accept-Language': 'nb'});
        ok(local.body.includes('href="/site/xphoot/master/xphoot/host?game=g1"') && local.body.includes('Start denne quizen'),
            'without a Base URL, the link is on this server; in Norwegian', local.body);
    } finally {
        state.siteBaseUrl = 'https://quiz.example.com/site';
    }

    for (const params of [{contentId: 'notagame', repository: 'com.enonic.cms.xphoot'}, {}, {contentId: 'g1', repository: 'system-repo'}]) {
        const other = panel(params);
        ok(other.body.includes('Select a quiz') && !other.body.includes('href'), 'other content gets no link', [params, other.body]);
    }
    drain();
};

exports.testRemotePage = () => {
    state.portalSite = fixtures.site;
    const res = require('/cms/controllers/remote/remote.js').GET({});
    ok(res.headers['Cache-Control'] === 'private, no-cache', 'remote page is revalidated', res.headers);
    const config = JSON.parse(JSON.parse(res.body).model.config);
    ok(config.wsUrl.startsWith('ws://') && config.t.remote.title === 'Host a game' && config.t.remote.pause === 'Pause',
        'remote config: the websocket, and the remote and host text', config);
    ok(config.screenUrl === 'https://quiz.example.com/site/screen' && JSON.stringify(config.games) === '[{"id":"g1","name":"Nerd quiz"},{"id":"g2","name":"One question"}]',
        'and the big screen and the quizzes to start', config);
    ok(config.remoteUrl === 'https://quiz.example.com/site/host', 'and this page, for the link that hands the game to another device', config);
    const site = require('/lib/xp/io').readText(require('/lib/xp/io').getResource('/cms/site.yaml').getStream());
    ok(site.includes('remote/remote.js"\n    order: 50\n    pattern: "/host"\n'), 'the site serves it at /host, where a game is hosted', site);
    ok(site.includes('host/host.js"\n    order: 50\n    pattern: "/screen/[A-Za-z0-9]{8}"'), 'and the big screen at /screen', site);

    const host = JSON.parse(require('/cms/controllers/host/host.js').GET({}).body).model;
    ok(host.remoteUrl === 'https://quiz.example.com/site/host', 'the big screen links to it on the public address', host.remoteUrl);
    ok(host.showing === false, 'without a screen code the big screen asks for one', host);
    const link = JSON.parse(require('/cms/controllers/host/host.js').GET({path: '/site/screen/K3X9P2M7'}).body).model;
    ok(link.showing === true && JSON.parse(link.config).screen === 'k3x9p2m7', 'a big screen link shows its game, with no form first', link);
    drain();
};
