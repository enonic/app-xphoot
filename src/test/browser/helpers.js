/* Shared helpers for the browser tests. */
const fs = require('node:fs');
const {expect} = require('@playwright/test');

/**
 * Replaces the browser's WebSocket with a fake game server connection, run in the page before its scripts.
 * window.__sent holds what the page sent (pings left out); __ws is the latest socket, __sockets all of them.
 * __ws.receive(msg) delivers a message, __ws.drop() loses the connection, and a socket marked dead
 * swallows everything, like a connection that died silently while a phone slept.
 */
const fakeWebSocket = () => {
    window.__sent = [];
    window.__sockets = [];
    window.WebSocket = class {
        static CONNECTING = 0;
        static OPEN = 1;

        constructor() {
            this.readyState = 0;
            this.listeners = {};
            this.dead = false;
            window.__ws = this;
            window.__sockets.push(this);
            setTimeout(() => {
                if (this.readyState === 0) {
                    this.readyState = 1;
                    this.emit('open', {});
                }
            }, 10);
        }

        addEventListener(type, listener) {
            (this.listeners[type] ||= []).push(listener);
        }

        emit(type, event) {
            (this.listeners[type] || []).forEach((listener) => listener(event));
        }

        send(data) {
            if (this.readyState !== 1) {
                throw new Error('WebSocket is not open');
            }
            if (this.dead) {
                return;
            }
            const message = JSON.parse(data);
            if (message.action === 'ping') {
                setTimeout(() => this.receive({action: 'pong'}), 5);
            } else {
                window.__sent.push(message);
            }
        }

        close() {
            this.readyState = 3;
        }

        drop() {
            this.readyState = 3;
            this.emit('close', {});
        }

        receive(message) {
            if (this.readyState === 1 && !this.dead) {
                this.emit('message', {data: JSON.stringify(message)});
            }
        }
    };
};

/** Opens a page with the fake game server, collecting page errors. */
const openPage = async (target, url, {clock = false} = {}) => {
    const page = await target.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
    if (clock) {
        await page.clock.install();
    }
    await page.addInitScript(fakeWebSocket);
    await page.goto(url);
    return page;
};

/** Message helpers for a page with the fake game server. */
const game = (page) => ({
    receive: (message) => page.evaluate((m) => window.__ws.receive(m), message),
    sent: () => page.evaluate(() => window.__sent),
    last: () => page.evaluate(() => window.__sent[window.__sent.length - 1]),
    count: () => page.evaluate(() => window.__sent.length),
    drop: () => page.evaluate(() => window.__ws.drop())
});

const focused = (page) => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);

const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

/** Checks a page with axe for WCAG 2.2 AA and best practice issues. */
const expectAccessible = async (page, name) => {
    // evaluated rather than added as a script tag, which the pages' CSP refuses
    await page.evaluate(axeSource);
    const result = await page.evaluate(() => window.axe.run(document, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']
    }));
    const violations = result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
    expect.soft(violations, `accessibility of ${name}`).toEqual([]);
};

/** A sample game for the host page. */
const GAME = {
    id: 'g1', name: 'Nerd quiz', questions: [
        {question: 'Q1?', red: 'A', blue: 'B', green: 'C', yellow: 'D', answer: 'blue', image: 'img1'},
        {question: 'Q2?', red: 'A', blue: 'B', answer: 'red'}
    ]
};

module.exports = {fakeWebSocket, openPage, game, focused, expectAccessible, axeSource, GAME};

/** Where the test server runs, for pages opened outside the test's own context. */
module.exports.BASE = `http://localhost:${Number(process.env.PORT) || 8790}`;
