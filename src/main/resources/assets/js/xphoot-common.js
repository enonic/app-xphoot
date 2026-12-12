// Tiny shared helpers for the master and player views. No dependencies.

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

/** Shows an element by removing the inline display override, falling back to the stylesheet. */
export const show = (el) => {
    el.style.display = '';
};

export const hide = (el) => {
    el.style.display = 'none';
};

/** Hides all the given panels except the one to show. */
export const showOnly = (panels, panel) => {
    for (const p of panels) {
        if (p !== panel) {
            hide(p);
        }
    }
    show(panel);
};

export const getJson = async (url, params = {}) => {
    const target = new URL(url, location.href);
    for (const [key, value] of Object.entries(params)) {
        target.searchParams.set(key, value);
    }
    const response = await fetch(target);
    if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}: ${target}`);
    }
    return response.json();
};

export const fadeOpacity = (el, to, duration) => {
    const from = getComputedStyle(el).opacity;
    el.getAnimations().forEach((a) => a.cancel());
    el.style.opacity = String(to);
    return el.animate([{opacity: from}, {opacity: to}], {duration, easing: 'ease-in-out'}).finished
        .catch(() => undefined);
};

const volumeFades = new WeakMap();

/** Fades the volume of an audio element. Resolves when done, or never if superseded by another fade. */
export const fadeVolume = (audio, to, duration) => {
    const token = {};
    volumeFades.set(audio, token);
    const from = audio.volume;
    const start = performance.now();

    return new Promise((resolve) => {
        const step = (now) => {
            if (volumeFades.get(audio) !== token) {
                return;
            }
            const t = duration > 0 ? Math.min((now - start) / duration, 1) : 1;
            audio.volume = from + (to - from) * t;
            if (t < 1) {
                requestAnimationFrame(step);
            } else {
                resolve();
            }
        };
        requestAnimationFrame(step);
    });
};

/**
 * Opens a game websocket that reconnects automatically and sends keep-alives.
 * Incoming messages are dispatched to handlers by their "action".
 */
export const createSocket = (url, {onOpen, onClose, handlers}) => {
    let ws;
    let keepAliveId;

    const connect = () => {
        ws = new WebSocket(url, ['game']);

        ws.addEventListener('open', () => {
            keepAliveId = setInterval(() => ws.send('{"action":"KeepAlive"}'), 30_000);
            onOpen?.();
        });

        ws.addEventListener('close', () => {
            clearInterval(keepAliveId);
            onClose?.();
            setTimeout(connect, 2000); // attempt to reconnect
        });

        ws.addEventListener('message', (event) => {
            const msg = JSON.parse(event.data);
            handlers[msg.action]?.(msg);
        });
    };

    connect();

    return {
        /** Returns false if the message could not be sent because the socket is not open. */
        send(msg) {
            if (ws.readyState !== WebSocket.OPEN) {
                return false;
            }
            ws.send(JSON.stringify(msg));
            return true;
        }
    };
};
