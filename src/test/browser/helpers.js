/* Shared helpers for the browser tests. */
const fs = require('node:fs');
const {expect} = require('@playwright/test');

/**
 * Replaces the browser's WebSocket with a fake game server connection, run in the page before its scripts.
 * window.__sent holds what the page sent (pings left out); __ws is the latest socket, __sockets all of them.
 * __ws.receive(msg) delivers a message, __ws.drop() loses the connection, and a socket marked dead
 * swallows everything, like a connection that died silently while a phone slept. It confirms a player's
 * answers, as the server does, unless window.__noAnswerAck is set.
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
                if (message.action === 'playerAnswer' && !window.__noAnswerAck) {
                    // the server confirms an answer it took; not on the page clock, which a test may hold
                    queueMicrotask(() => this.receive({action: 'answerAck', number: message.number, answer: message.answer}));
                }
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
    // SCHEME=dark runs the tests with the phone in dark mode (pnpm test:browser:dark)
    if (process.env.SCHEME) {
        await page.emulateMedia({colorScheme: process.env.SCHEME});
    }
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
    // the screen as it is once a fade into it is over: half faded in, or half way to a new background
    // colour (the end screen's gold), its text has less contrast
    await page.evaluate(() => document.getAnimations()
        .filter((a) => a.animationName === 'panel-in' || a.transitionProperty === 'background-color')
        .forEach((a) => a.finish()));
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

/** The code of the big screen link of the game in the tests. */
const SCREEN = 'k3x9p2m7';
const PIN = '12345';
const START = Date.UTC(2026, 11, 24, 18);

/**
 * A game as the server runs it, by the server's own rules (lib/xphoot/play.ts, compiled), on a clock the
 * test moves with wait(ms). show() sends the big screen page the state the server would send.
 */
const createGame = (page, {quiz = GAME, nicks = []} = {}) => {
    const play = require('../../../build/compiled/lib/xphoot/play.js');
    let now = START;
    let current = {
        ...play.newGame({gameId: quiz.id, repository: 'com.enonic.cms.xphoot', name: quiz.name, questions: quiz.questions, hostPin: 'quiz42', screen: SCREEN, remote: null}, now),
        nicks: [...nicks]
    };
    const change = (next) => {
        if (!next) {
            throw new Error('the rules refused the change');
        }
        current = {...next, revision: (current.revision ?? 0) + 1}; // as the server counts the changes
        return api.show();
    };
    const api = {
        get game() {
            return current;
        },
        /** The state the big screens get. */
        state: () => play.screenState(current, PIN, now),
        remoteState: () => play.remoteState(current, now),
        /** Sends the page the state, as the server does after each change. */
        // as JSON text: handing objects over to the page drops a "__proto__" key
        show: (target = page) => target.evaluate((json) => window.__ws.receive(JSON.parse(json)),
            JSON.stringify({action: 'state', pin: PIN, state: api.state()})),
        wait: (ms) => {
            now += ms;
        },
        join: (...names) => change({...current, nicks: [...current.nicks, ...names]}),
        start: () => change(play.start(current, now)),
        answer: (nick, color) => change(play.answer(current, nick, color, undefined, current.number, now)),
        /** The step's time is up, or Next. */
        next: () => change(play.next(current, now)),
        pause: () => change(play.togglePause(current, now)),
        mute: () => change(play.toggleMute(current))
    };
    return api;
};

/** Opens the big screen link of the game, and the server answers its join. */
const openScreen = async (target, {clock = true, path = `/host.html/${SCREEN.toUpperCase()}`} = {}) => {
    const page = await openPage(target, path, {clock});
    if (clock) {
        await page.clock.runFor(100);
    }
    await expect.poll(() => page.evaluate(() => window.__sent)).toContainEqual({action: 'join', role: 'screen', screen: SCREEN});
    await page.evaluate((m) => window.__ws.receive(m), {action: 'joinAck', pin: PIN, name: GAME.name, gameId: GAME.id});
    return page;
};

/**
 * The scoreboard's rows as they read on screen, e.g. '🥇 carol ▲ 1 +950 1825': medal, nick, places moved,
 * points for the question and total, leaving out what only screen readers get.
 */
const boardRows = (page) => page.locator('#scoresPlayers li').evaluateAll((items) => items.map((li) =>
    [...li.querySelectorAll('span:not(.visually-hidden)')].map((span) => span.textContent).join(' ')));

/** Images shown without width and height attributes, which would shift the layout when they load. */
const unsized = (page) => page.$$eval('img', (images) => images
    .filter((img) => img.checkVisibility() && !(img.getAttribute('width') && img.getAttribute('height')))
    .map((img) => img.outerHTML));

module.exports = {fakeWebSocket, openPage, game, focused, expectAccessible, axeSource, GAME, SCREEN, PIN, createGame, openScreen, boardRows, unsized};

/** Where the test server runs, for pages opened outside the test's own context. */
module.exports.BASE = `http://localhost:${Number(process.env.PORT) || 8790}`;
