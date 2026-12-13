// Service worker for the installed xpHoot app (served at <site>/sw.js by cms/controllers/pwa/sw.js).
//
// It deliberately caches nothing: pages and files always come from the network and the browser's
// HTTP cache, whose rules keep every build's files apart. An installed app therefore never runs an
// old version. All it adds is a friendly page instead of the browser's error when there is no network,
// and it takes a photo shared to the app (share_target in the manifest) over to the join form.

// A classic worker script, not a module, so `self` keeps the webworker library's type, that of any
// worker. What a service worker has besides, as far as used here:
interface WorkerGlobalScope {
    readonly clients: Clients;
    skipWaiting(): Promise<void>;
}
interface WorkerGlobalScopeEventMap {
    install: ExtendableEvent;
    activate: ExtendableEvent;
    fetch: FetchEvent;
}

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// The shared photo waits here for the player page, which takes it out (see xphoot-player)
const SHARE_CACHE = 'xphoot-share';
const SHARED_PHOTO = 'shared-photo';

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    if (event.request.method === 'POST' && url.searchParams.get('share') === 'photo') {
        event.respondWith(takeSharedPhoto(event.request, url));
        return;
    }
    if (event.request.mode !== 'navigate') {
        return; // everything else goes to the network as usual
    }
    event.respondWith(fetch(event.request).catch(() => offlinePage()));
});

/** Keeps the photo shared to the app, and opens the player page, which picks it up. */
async function takeSharedPhoto(request: Request, url: URL): Promise<Response> {
    url.searchParams.set('share', 'ready');
    try {
        const photo = (await request.formData()).get('photo');
        if (photo instanceof Blob && photo.type.startsWith('image/')) {
            const cache = await caches.open(SHARE_CACHE);
            await cache.put(SHARED_PHOTO, new Response(photo, {headers: {'Content-Type': photo.type}}));
        } else {
            url.searchParams.delete('share');
        }
    } catch {
        url.searchParams.delete('share'); // not a photo: just the join form
    }
    return Response.redirect(url.href, 303);
}

function offlinePage(): Response {
    return new Response(OFFLINE_HTML, {
        status: 503,
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            // its style and its one script are inline, the script allowed by its hash (no inline event handlers);
            // nothing else may load. The script reloads when the connection comes back, and every 5 s while the
            // browser says it is online: it may be before the network works, or the server may be down
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-f8USuQIF1/AXzInv8jJRfIL0Tvebsa5Zwh+Yjkq4psA='; base-uri 'none'",
            'Cache-Control': 'no-store'
        }
    });
}

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex, nofollow">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#51a8fa">
<title>Offline – xpHoot</title>
<style>
    html { height: 100%; }
    body {
        min-height: 100%; margin: 0; display: flex; align-items: center; justify-content: center;
        padding: 1.5rem; box-sizing: border-box; background: #51a8fa; color: #1a1a1a;
        font: 1.125rem/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; text-align: center;
    }
    main { max-width: 24rem; padding: 1.5rem; border-radius: 1rem; background: #fafad2; }
    h1 { margin: 0 0 0.5rem; font-size: 1.5rem; }
    p { margin: 0 0 1.25rem; }
    button {
        min-height: 3rem; padding: 0.5rem 1.5rem; border: 0; border-radius: 0.75rem;
        background: #1a1a1a; color: #fff; font: inherit; font-weight: 700;
    }
    button:focus-visible { outline: 3px solid #1a1a1a; outline-offset: 3px; }
</style>
</head>
<body>
<main>
    <h1>You're offline</h1>
    <p>xpHoot needs a connection to play. Check your Wi-Fi or mobile data – the game comes back by itself.</p>
    <button type="button">Try again</button>
</main>
<script>const retry = () => location.reload(); document.querySelector('button').addEventListener('click', retry); addEventListener('online', retry); if (navigator.onLine) setTimeout(retry, 5000);</script>
</body>
</html>`;
