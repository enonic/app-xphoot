/*
 * Serves the app's pages for browser tests without an XP server: the page templates are filled in
 * like the controllers do, and the APIs the pages call are stubbed. Scripts and stylesheets are the
 * compiled ones in build/compiled (run "pnpm build" first); other files come from src/main/resources. Tests stand in for the game server with a fake WebSocket (see helpers.js).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const RESOURCES = path.resolve(__dirname, '../../main/resources');
const COMPILED = path.resolve(__dirname, '../../../build/compiled');

/** A file of the app as it is served: compiled if it is compiled, else the source. */
const resource = (name) => {
    const compiled = path.join(COMPILED, name);
    return fs.existsSync(compiled) ? compiled : path.join(RESOURCES, name);
};

if (!fs.existsSync(path.join(COMPILED, 'assets/js/xphoot-host.js'))) {
    throw new Error('No compiled scripts in build/compiled: run "pnpm build" first');
}
const PORT = Number(process.env.PORT) || 8790;

const PWA = {
    manifestUrl: '/manifest.webmanifest',
    swUrl: '/sw.js',
    swScope: '/',
    icon: '/assets/img/icon.svg',
    touchIcon: '/assets/img/apple-touch-icon.png',
    themeColor: '#51a8fa'
};

const HOST_CONFIG = {
    wsUrl: 'ws://localhost/ws',
    soundUrl: '/assets/audio/cheers.mp3',
    mediaUrl: '/media',
    songUrl: '/song',
    qrCodeUrl: '/qrcode',
    qrCodeSize: 600,
    music: {},
    screen: ''
};
const REMOTE_URL = 'http://localhost/remote.html';

/** The app's phrases (src/main/resources/i18n), nested by key like the controllers send them. */
const phrases = (lang, sections) => {
    const read = (file) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n')
        .filter((line) => line.trim() && !line.trim().startsWith('#'))
        .map((line) => [line.substring(0, line.indexOf('=')).trim(), line.substring(line.indexOf('=') + 1).trim()]) : [];
    const flat = new Map([...read(path.join(RESOURCES, 'i18n/phrases.properties')),
        ...(lang === 'en' ? [] : read(path.join(RESOURCES, `i18n/phrases_${lang}.properties`)))]);
    const nested = {};
    for (const [key, value] of flat) {
        const keys = key.split('.');
        if (sections.includes(keys[0])) {
            let node = nested;
            keys.slice(0, -1).forEach((k) => (node = node[k] ??= {}));
            node[keys[keys.length - 1]] = value;
        }
    }
    return nested;
};

/** Norwegian for browsers that ask for it first, as lib/xphoot/i18n.js decides. */
const language = (req) => {
    const first = String(req.headers['accept-language'] || '').split(',')
        .map((part) => part.trim().split(/[-;]/)[0].toLowerCase())
        .find((base) => ['nb', 'nn', 'no', 'en'].includes(base));
    return ['nb', 'nn', 'no'].includes(first) ? 'no' : 'en';
};

/**
 * The Content-Security-Policy header the app sets (lib/xphoot/csp.js), so the browser enforces it in
 * every test: that library run against the CSP stand-in of the XP tests.
 */
const cspHeader = (method, ...args) => {
    const cspMock = require('../resources/test/csp-mock.js');
    const lib = {};
    new Function('require', 'exports', fs.readFileSync(resource('lib/xphoot/csp.js'), 'utf8'))(
        (name) => (name === '/lib/xp/portal' ? cspMock.portal : null), lib);
    lib[method](...args);
    return cspMock.take();
};

const escapeText = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (value) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Fills in a Thymeleaf template the way the page controllers do, for the parts the pages use. */
const render = (template, {config, assets, lang, t}) => {
    let html = fs.readFileSync(path.join(RESOURCES, template), 'utf8');
    // text: ${t.x.y} or |… ${t.x.y} …|; attributes: alt="…" data-th-alt="${t.x.y}"; lang="en" data-th-lang="${lang}"
    const phrase = (key) => key.split('.').reduce((node, k) => node?.[k], t) ?? `?${key}?`;
    const value = (expression) => expression.startsWith('|')
        ? expression.slice(1, -1).replace(/\$\{t\.([\w.]+)\}/g, (m, key) => phrase(key))
        : phrase(expression.replace(/^\$\{t\.|\}$/g, ''));
    html = html.replace(/ data-th-text="(\|[^"|]*\$\{t\.[^"|]*\||\$\{t\.[\w.]+\})"([^>]*)>[^<]*</g, (m, expr, rest) => `${rest}>${escapeText(value(expr))}<`);
    html = html.replace(/([\w-]+)="[^"]*" data-th-\1="\$\{t\.([\w.]+)\}"/g, (m, attr, key) => `${attr}="${escapeAttr(phrase(key))}"`);
    html = html.replace(/lang="en" data-th-lang="\$\{lang\}"/, `lang="${lang}"`);
    html = html.replace(/href="[^"]*" data-th-href="\$\{remoteUrl\}"/, `href="${REMOTE_URL}"`);
    if (config) {
        html = html.replace('data-th-data-config="${config}"', `data-config="${escapeAttr(JSON.stringify(config))}"`);
    }
    // data-th-src="${assets.js}" src="../../../assets/js/x.js" -> src="/assets/js/x.js"
    html = html.replace(/data-th-(href|src)="\$\{assets\.(\w+)\}"(?: \1="[^"]*")?/g,
        (match, attr, name) => `${attr}="/assets/${assets[name]}"`);
    html = html.replace(/data-th-([a-z-]+)="\$\{pwa\.(\w+)\}"(?: \1="[^"]*")?/g, (match, attr, name) => `${attr}="${PWA[name]}"`);
    if (LOGO.includes('christmas')) {
        html = html.replace(/<body data-th-classappend="[^"]*"/, '<body class="christmas"'); // snow on the front page
    }
    return html.replace(/ data-th-[a-z-]+="[^"]*"/g, '');
};

const LOGO = process.env.LOGO || 'img/logo.svg';
const COMMON = {logo: LOGO, pwa: 'js/xphoot-pwa.js', common: 'js/xphoot-common.js'};

/** A page; its config may depend on the request's URL. */
const page = (template, sections, assets, config, csp = {}) => Object.assign((lang, url) => {
    const t = phrases(lang, sections);
    const pageConfig = typeof config === 'function' ? config(url) : config;
    return render(template, {lang, t, assets: {...COMMON, ...assets}, config: pageConfig && {...pageConfig, lang, t}});
}, {csp: cspHeader('page', {mode: 'live'}, csp)});

const PAGES = {
    '/host.html': page('cms/controllers/host/host.html', ['host', 'shape'],
        {css: 'css/xphoot-host.css', js: 'js/xphoot-host.js'}, HOST_CONFIG, {music: true}),
    '/player.html': page('cms/controllers/player/player.html', ['player', 'shape'],
        {css: 'css/xphoot-player.css', js: 'js/xphoot-player.js'}, {wsUrl: 'ws://localhost/ws'}),
    '/remote.html': page('cms/controllers/remote/remote.html', ['remote', 'host'],
        {css: 'css/xphoot-remote.css', js: 'js/xphoot-remote.js'},
        (url) => ({
            wsUrl: 'ws://localhost/ws',
            screenUrl: `http://localhost:${PORT}/host.html`,
            remoteUrl: `http://localhost:${PORT}/remote.html`,
            games: [{id: 'g1', name: 'Nerd quiz'}, {id: 'g2', name: 'Music quiz'}],
            selectedGame: ['g1', 'g2'].includes(url.searchParams.get('game')) ? url.searchParams.get('game') : '',
            // ?startPin=1: as for a site whose config sets a start PIN
            startPin: url.searchParams.has('startPin')
        })),
    '/index.html': page('cms/pages/default/default.html', ['front'], {css: 'css/main.css'}),
    // with the sample content of the template
    '/result.html': page('cms/controllers/result/result.html', ['result'], {css: 'css/xphoot-result.css'}),
    // a quiz as Content Studio shows it, with the sample content of the template
    '/game.html': page('cms/controllers/game/game.html', ['game', 'shape'], {css: 'css/xphoot-game.css'})
};

/**
 * The app's manifest (lib/xphoot/pwa.js) for a site at the root, with the assets where this server has
 * them and the pages at their .html names.
 */
const manifest = () => {
    const pwa = {};
    const libs = {
        '/lib/xp/portal': {getSite: () => ({_path: ''}), pageUrl: ({path}) => path},
        '/lib/xphoot/assets': {
            assetUrls: (paths) => Object.fromEntries(Object.entries(paths).map(([name, file]) => [name, `/assets/${file}`]))
        }
    };
    new Function('require', 'exports', fs.readFileSync(resource('lib/xphoot/pwa.js'), 'utf8'))((name) => libs[name], pwa);
    const result = pwa.manifest();
    result.shortcuts = result.shortcuts.map((shortcut) => ({...shortcut, url: `${shortcut.url}.html`}));
    return result;
};

const TYPES = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.mp3': 'audio/mpeg', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json'
};

const send = (res, status, type, body, csp) => {
    res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-cache', ...(csp ? {'Content-Security-Policy': csp} : {})});
    res.end(body);
};

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname === '/' ? '/index.html' : url.pathname;
    // a big screen link, /host.html/<screen code>: the page shows the game of the code
    const screen = /^\/host\.html\/([A-Za-z0-9]{8})$/.exec(route)?.[1]?.toLowerCase();
    if (screen) {
        const host = page('cms/controllers/host/host.html', ['host', 'shape'], {css: 'css/xphoot-host.css', js: 'js/xphoot-host.js'},
            {...HOST_CONFIG, screen}, {music: true});
        let html = host(language(req), url).replace('<div id="selectPanel"', '<div id="selectPanel" hidden'); // data-th-hidden="${showing}"
        // ?pin=: the game is in its lobby, so the page comes with its QR code (data-th-src="${joinQr}")
        const pin = url.searchParams.get('pin');
        if (/^\d{5}$/.test(pin ?? '')) {
            html = html.replace(/(<figure id="joinQr">[^]*?<img )/, `$1src="/qrcode?pin=${pin}&amp;size=600" `);
        }
        return send(res, 200, 'text/html', html, host.csp);
    }
    if (PAGES[route]) {
        return send(res, 200, 'text/html', PAGES[route](language(req), url), PAGES[route].csp);
    }
    if (route === '/manifest.webmanifest') {
        return send(res, 200, TYPES['.webmanifest'], JSON.stringify(manifest()));
    }
    if (route === '/sw.js') {
        return send(res, 200, 'text/javascript', fs.readFileSync(resource('assets/js/xphoot-sw.js')), cspHeader('serviceWorker'));
    }
    // stubbed APIs: a picture for every image, and a QR code
    if (route === '/media' || route === '/song') {
        // the sample is the touch icon, 180 × 180
        const image = url.searchParams.get('imageId') ? {url: '/sample/image.png', width: 180, height: 180} : {url: null};
        return send(res, 200, 'application/json', JSON.stringify(image));
    }
    if (route === '/qrcode' || route.startsWith('/sample/')) {
        return send(res, 200, 'image/png', fs.readFileSync(path.join(RESOURCES, 'assets/img/apple-touch-icon.png')));
    }
    if (route.startsWith('/assets/')) {
        const name = path.normalize(route).replace(/^(\.\.[/\\])+/, '');
        const file = resource(name);
        const inAssets = [RESOURCES, COMPILED].some((root) => file.startsWith(path.join(root, 'assets')));
        if (inAssets && fs.existsSync(file) && fs.statSync(file).isFile()) {
            return send(res, 200, TYPES[path.extname(file)] || 'application/octet-stream', fs.readFileSync(file));
        }
    }
    return send(res, 404, 'text/plain', 'Not found');
});

server.listen(PORT, () => console.log(`xpHoot test pages on http://localhost:${PORT}`));
