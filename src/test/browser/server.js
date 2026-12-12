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

// the host key of the game every big screen link leads to
const SCREEN_KEY = 'screenkeyscreenkey1234';

const HOST_CONFIG = {
    wsUrl: 'ws://localhost/ws',
    mediaUrl: '/media',
    songUrl: '/song',
    qrCodeUrl: '/qrcode',
    remoteUrl: 'http://localhost/remote.html',
    games: [{id: 'g1', name: 'Nerd quiz', musicUrl: ''}]
};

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
    if (config?.remoteUrl) {
        html = html.replace(/href="[^"]*" data-th-href="\$\{remoteUrl\}"/, `href="${escapeAttr(config.remoteUrl)}"`);
    }
    if (config) {
        html = html.replace('data-th-data-config="${config}"', `data-config="${escapeAttr(JSON.stringify(config))}"`);
    }
    // data-th-src="${assets.js}" src="../../../assets/js/x.js" -> src="/assets/js/x.js"
    html = html.replace(/data-th-(href|src)="\$\{assets\.(\w+)\}"(?: \1="[^"]*")?/g,
        (match, attr, name) => `${attr}="/assets/${assets[name]}"`);
    html = html.replace(/data-th-([a-z-]+)="\$\{pwa\.(\w+)\}"(?: \1="[^"]*")?/g, (match, attr, name) => `${attr}="${PWA[name]}"`);
    return html.replace(/ data-th-[a-z-]+="[^"]*"/g, '');
};

const LOGO = process.env.LOGO || 'img/logo.svg';
const COMMON = {logo: LOGO, pwa: 'js/xphoot-pwa.js', common: 'js/xphoot-common.js'};

const page = (template, sections, assets, config, csp = {}) => Object.assign((lang) => {
    const t = phrases(lang, sections);
    return render(template, {lang, t, assets: {...COMMON, ...assets}, config: config && {...config, lang, t}});
}, {csp: cspHeader('page', {mode: 'live'}, csp)});

const PAGES = {
    '/host.html': page('cms/controllers/host/host.html', ['host', 'shape'],
        {css: 'css/xphoot-host.css', js: 'js/xphoot-host.js'}, HOST_CONFIG, {music: true}),
    '/player.html': page('cms/controllers/player/player.html', ['player', 'shape'],
        {css: 'css/xphoot-player.css', js: 'js/xphoot-player.js'}, {wsUrl: 'ws://localhost/ws'}),
    '/remote.html': page('cms/controllers/remote/remote.html', ['remote', 'host'],
        {css: 'css/xphoot-remote.css', js: 'js/xphoot-remote.js'},
        {wsUrl: 'ws://localhost/ws', hostUrl: `http://localhost:${PORT}/host.html`, games: [{id: 'g1', name: 'Nerd quiz'}]}),
    '/index.html': page('cms/pages/default/default.html', ['front'], {css: 'css/main.css'}),
    // with the sample content of the template
    '/result.html': page('cms/controllers/result/result.html', ['result'], {css: 'css/xphoot-result.css'})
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
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json'
};

const send = (res, status, type, body, csp) => {
    res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-cache', ...(csp ? {'Content-Security-Policy': csp} : {})});
    res.end(body);
};

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname === '/' ? '/index.html' : url.pathname;
    // a big screen link, /host.html/<screen code>: the host controller finds the game of the code; here,
    // the codes zzzzzzzz leads to none and every other to game 12345 of quiz g1, with the host key SCREEN_KEY
    const screen = /^\/host\.html\/([A-Za-z0-9]{8})$/.exec(route)?.[1]?.toLowerCase();
    if (screen) {
        const host = page('cms/controllers/host/host.html', ['host', 'shape'], {css: 'css/xphoot-host.css', js: 'js/xphoot-host.js'},
            {...HOST_CONFIG, screen: screen === 'zzzzzzzz' ? null : {pin: '12345', key: SCREEN_KEY, game: 'g1'}}, {music: true});
        return send(res, 200, 'text/html', host(language(req)), host.csp);
    }
    if (PAGES[route]) {
        return send(res, 200, 'text/html', PAGES[route](language(req)), PAGES[route].csp);
    }
    if (route === '/manifest.webmanifest') {
        return send(res, 200, TYPES['.webmanifest'], JSON.stringify(manifest()));
    }
    if (route === '/sw.js') {
        return send(res, 200, 'text/javascript', fs.readFileSync(resource('assets/js/xphoot-sw.js')), cspHeader('serviceWorker'));
    }
    // stubbed APIs: a picture for every image, and a QR code
    if (route === '/media' || route === '/song') {
        return send(res, 200, 'application/json', JSON.stringify({url: url.searchParams.get('imageId') ? '/sample/image.png' : null}));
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
