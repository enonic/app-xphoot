/*
 * Serves the app's pages for browser tests without an XP server: the page templates are filled in
 * like the controllers do, assets come straight from src/main/resources/assets, and the APIs the
 * pages call are stubbed. Tests stand in for the game server with a fake WebSocket (see helpers.js).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const RESOURCES = path.resolve(__dirname, '../../main/resources');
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
    mediaUrl: '/media',
    trackUrl: '/track',
    songUrl: '/song',
    qrCodeUrl: '/qrcode',
    hostPinRequired: false,
    games: [{id: 'g1', name: 'Nerd quiz', musicUrl: ''}]
};

const escapeAttr = (value) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Fills in a Thymeleaf template the way the page controllers do, for the parts the pages use. */
const render = (template, {config, assets}) => {
    let html = fs.readFileSync(path.join(RESOURCES, template), 'utf8');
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

const PAGES = {
    '/host.html': () => render('cms/controllers/host/host.html', {
        config: HOST_CONFIG, assets: {...COMMON, css: 'css/xphoot-host.css', js: 'js/xphoot-host.js'}
    }),
    '/player.html': () => render('cms/controllers/player/player.html', {
        config: {wsUrl: 'ws://localhost/ws'}, assets: {...COMMON, css: 'css/xphoot-player.css', js: 'js/xphoot-player.js'}
    }),
    '/index.html': () => render('cms/pages/default/default.html', {assets: {...COMMON, css: 'css/main.css'}}),
    // with the sample content of the template
    '/result.html': () => render('cms/controllers/result/result.html', {assets: {...COMMON, css: 'css/xphoot-result.css'}})
};

const MANIFEST = {
    id: '/', name: 'xpHoot', short_name: 'xpHoot', description: 'A live quiz game', lang: 'en', start_url: '/', scope: '/',
    display: 'standalone', background_color: '#51a8fa', theme_color: '#51a8fa',
    icons: [
        {src: '/assets/img/icon.svg', type: 'image/svg+xml', sizes: 'any', purpose: 'any'},
        {src: '/assets/img/icon.svg', type: 'image/svg+xml', sizes: 'any', purpose: 'maskable'},
        {src: '/assets/img/apple-touch-icon.png', type: 'image/png', sizes: '180x180', purpose: 'any'}
    ],
    shortcuts: [
        {name: 'Join a game', short_name: 'Join', url: '/player.html'},
        {name: 'Host a game', short_name: 'Host', url: '/host.html'}
    ]
};

const TYPES = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json'
};

const send = (res, status, type, body) => {
    res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-cache'});
    res.end(body);
};

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname === '/' ? '/index.html' : url.pathname;
    if (PAGES[route]) {
        return send(res, 200, 'text/html', PAGES[route]());
    }
    if (route === '/manifest.webmanifest') {
        return send(res, 200, TYPES['.webmanifest'], JSON.stringify(MANIFEST));
    }
    if (route === '/sw.js') {
        return send(res, 200, 'text/javascript', fs.readFileSync(path.join(RESOURCES, 'assets/js/xphoot-sw.js')));
    }
    // stubbed APIs: a picture for every image, and a QR code
    if (route === '/media' || route === '/song' || route === '/track') {
        return send(res, 200, 'application/json', JSON.stringify({url: url.searchParams.get('imageId') ? '/sample/image.png' : null}));
    }
    if (route === '/qrcode' || route.startsWith('/sample/')) {
        return send(res, 200, 'image/png', fs.readFileSync(path.join(RESOURCES, 'assets/img/apple-touch-icon.png')));
    }
    if (route.startsWith('/assets/')) {
        const file = path.join(RESOURCES, path.normalize(route).replace(/^(\.\.[/\\])+/, ''));
        if (file.startsWith(path.join(RESOURCES, 'assets')) && fs.existsSync(file) && fs.statSync(file).isFile()) {
            return send(res, 200, TYPES[path.extname(file)] || 'application/octet-stream', fs.readFileSync(file));
        }
    }
    return send(res, 404, 'text/plain', 'Not found');
});

server.listen(PORT, () => console.log(`xpHoot test pages on http://localhost:${PORT}`));
