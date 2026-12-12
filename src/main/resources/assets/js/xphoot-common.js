// Tiny shared helpers for the master and player views. No dependencies.

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const show = (el) => {
    el.hidden = false;
};

export const hide = (el) => {
    el.hidden = true;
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
const PING_INTERVAL = 15_000;
const PONG_TIMEOUT = 5_000;

/**
 * A websocket that keeps itself connected. Phones drop or freeze connections while the screen is off,
 * often without a close event, so the server is pinged regularly and right after the page becomes
 * visible again; a socket that does not answer is replaced at once.
 */
export const createSocket = (url, {onOpen, onClose, handlers}) => {
    let ws;
    let pingId, pongTimeoutId, reconnectId;
    let closed = true;

    const connect = () => {
        clearTimeout(reconnectId);
        const socket = new WebSocket(url, ['game']);
        ws = socket;

        socket.addEventListener('open', () => {
            if (socket !== ws) {
                return;
            }
            closed = false;
            pingId = setInterval(ping, PING_INTERVAL);
            onOpen?.();
        });

        socket.addEventListener('close', () => {
            if (socket === ws) {
                lost(2000);
            }
        });

        socket.addEventListener('message', (event) => {
            if (socket !== ws) {
                return;
            }
            clearTimeout(pongTimeoutId);
            const msg = JSON.parse(event.data);
            handlers[msg.action]?.(msg);
        });
    };

    /** Drops the current socket (without waiting for it to close) and reconnects after the delay. */
    const lost = (delay) => {
        clearInterval(pingId);
        clearTimeout(pongTimeoutId);
        const old = ws;
        ws = null;
        try {
            old?.close();
        } catch {
            // already closed
        }
        if (!closed) {
            closed = true;
            onClose?.();
        }
        clearTimeout(reconnectId);
        reconnectId = setTimeout(connect, delay);
    };

    const ping = () => {
        if (ws?.readyState !== WebSocket.OPEN) {
            return;
        }
        ws.send('{"action":"ping"}');
        clearTimeout(pongTimeoutId);
        pongTimeoutId = setTimeout(() => lost(0), PONG_TIMEOUT);
    };

    // Coming back from a locked screen or a background tab: check the connection right away
    const check = () => {
        if (document.visibilityState !== 'visible') {
            return;
        }
        if (ws?.readyState === WebSocket.OPEN) {
            ping();
        } else if (!ws || ws.readyState !== WebSocket.CONNECTING) {
            lost(0);
        }
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('online', check);

    connect();

    return {
        /** Returns false if the message could not be sent because the socket is not open. */
        send(msg) {
            if (ws?.readyState !== WebSocket.OPEN) {
                return false;
            }
            ws.send(JSON.stringify(msg));
            return true;
        }
    };
};
