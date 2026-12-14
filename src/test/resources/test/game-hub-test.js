const {drain, getMap, ok, eventListeners, fixtures} = require('/test/mocks.js');
const hub = require('/apis/game-hub/game-hub.js');

const WS_DATA = {repository: 'com.enonic.cms.xphoot', branch: 'master'};

const msg = (session, message, data = WS_DATA) => {
    hub.webSocketEvent({type: 'message', session: {id: session}, data, message: JSON.stringify(message)});
    return drain();
};
const close = (session) => {
    hub.webSocketEvent({type: 'close', session: {id: session}, data: WS_DATA});
    return drain();
};
const sent = (entries, to) => entries.filter((e) => e.ws === 'send' && e.to === to).map((e) => e.msg);
const grouped = (entries, group) => entries.filter((e) => e.ws === 'group' && (!group || e.group === group)).map((e) => e.msg);
/** What the big screens of a game were sent: the state of the game. */
const screens = (entries, pin) => grouped(entries, `${pin}/screen`).map((m) => m.state);
/** What the remote control was sent: its state. */
const remoteStates = (entries, remote) => sent(entries, remote).filter((m) => m.action === 'remoteState').map((m) => m.state);
const gamesMap = () => getMap('com.enonic.app.xphoot.games');

const HOST_PIN = 'Quiz42'; // the PIN a host picks for its game
let codes = 0;
/** A new screen code: 8 lower case letters and digits. */
const newCode = () => `scrn${String(++codes).padStart(4, '0')}`;

/** A remote control starts a game of g1 (or another quiz) and returns its pin. */
const startGame = (remote, gameId = 'g1') =>
    sent(msg(remote, {action: 'join', role: 'control', gameId, hostPin: HOST_PIN, screen: newCode()}), remote)[0].pin;

/** Pretends the current step started some time ago. */
const stepStartedAgo = (pin, ms) => gamesMap().modify({
    key: pin, ttlSeconds: 21600, func: (game) => ({...game, step: {...game.step, startedAt: game.step.startedAt - ms}})
});

/** Lets the current step's time run out and ticks, as the big screens do; returns what was sent. */
const timeUp = (pin, from) => {
    const {step} = gamesMap().get(pin);
    stepStartedAgo(pin, step.duration);
    return msg(from, {action: 'tick', pin, step: step.id});
};

exports.testHandshake = () => {
    const handshake = hub.GET({webSocket: {}});
    ok(handshake.webSocket.data.repository === 'com.enonic.cms.xphoot' && handshake.webSocket.data.branch === 'master',
        'handshake keeps repository and branch', handshake);
    ok(hub.GET({}).status === 404, 'no websocket: 404');
    drain();
};

exports.testStartingAndJoining = () => {
    drain();
    const code = newCode();
    let out = msg('s-remote', {action: 'join', role: 'control', gameId: 'g1', screen: code});
    ok(sent(out, 's-remote')[0].errorType === 'wrongHostPin', 'starting a game needs a host PIN', out);
    for (const hostPin of ['abc', 'with space', 'tøys', 'x'.repeat(33), 42424]) {
        out = msg('s-remote', {action: 'join', role: 'control', gameId: 'g1', hostPin, screen: code});
        ok(sent(out, 's-remote')[0].errorType === 'wrongHostPin', `letters and digits, 4 to 32: ${hostPin}`, out);
    }
    for (const screen of [undefined, 'short', 'K3X9P2M7', 'k3x9p2m7x']) {
        out = msg('s-remote', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, screen});
        ok(sent(out, 's-remote')[0].error, 'and a screen code of 8 lower case letters and digits', [screen, out]);
    }
    out = msg('s-remote', {action: 'join', role: 'control', gameId: 'notagame', hostPin: HOST_PIN, screen: code});
    ok(sent(out, 's-remote')[0].errorType === 'wrongGame', 'and a quiz', out);

    out = msg('s-remote', {action: 'join', role: 'control', gameId: 'g1', hostPin: ' S3cRET ', screen: code});
    const [ack, state] = sent(out, 's-remote');
    ok(/^\d{5}$/.test(ack.pin) && ack.created === true && ack.name === 'Nerd quiz' && ack.gameId === 'g1' && ack.screen === code,
        'a remote control starts a game, with a 5 digit pin and its screen code', ack);
    ok(!ack.game && !ack.questions, 'without the questions', ack);
    ok(state.action === 'remoteState' && state.state.phase === 'lobby' && state.state.questions === 2
        && state.state.screens === 0 && state.state.players.length === 0, 'and is told where the game is', state);
    const {pin} = ack;
    ok(gamesMap().get(pin).hostPin === 's3cret' && gamesMap().get(pin).remote === 's-remote', 'the host PIN is kept in lower case', gamesMap().get(pin));
    ok(gamesMap().ttls[pin] === 21600, 'game is in the shared map with a TTL', gamesMap().ttls[pin]);

    out = msg('s-other', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, screen: code});
    ok(sent(out, 's-other')[0].errorType === 'notConnected', 'a code in use is not given to another game', out);
    out = msg('s-one', {action: 'join', role: 'control', gameId: 'g2', hostPin: HOST_PIN, screen: newCode()});
    ok(sent(out, 's-one')[1].state.questions === 1, 'a single question becomes a list', out);

    out = msg('p1', {action: 'join', role: 'player', nick: 'alice', pin: Number(pin)});
    ok(sent(out, 'p1')[0].nick === 'alice' && sent(out, 'p1')[0].pin === pin, 'player joins, pin sent as number', out);
    ok(JSON.stringify(remoteStates(out, 's-remote')[0]?.players) === '["alice"]', 'the remote control is told about the player', out);
    out = msg('p2', {action: 'join', role: 'player', nick: 'alice', pin});
    ok(sent(out, 'p2')[0].errorType === 'wrongNick', 'taken nick is rejected', out);
    out = msg('p2', {action: 'join', role: 'player', nick: 'bob', pin});
    ok(sent(out, 'p2')[0].nick === 'bob', 'second player joins', out);
    out = msg('p3', {action: 'join', role: 'player', nick: 'carol', pin: '99999'});
    ok(sent(out, 'p3')[0].errorType === 'wrongPin', 'wrong pin is rejected', out);
    out = msg('p3', {action: 'join', role: 'player', nick: '   ', pin});
    ok(sent(out, 'p3')[0].errorType === 'wrongNick', 'empty nick is rejected', out);
    ok(getMap('com.enonic.app.xphoot.sessions').ttls.p1 === 21600, 'sessions expire too');
    out = msg('p1', {action: 'KeepAlive'});
    ok(out.length === 0, 'unknown actions are ignored', out);
    out = msg('p1', {action: 'ping'});
    ok(out.length === 1 && sent(out, 'p1')[0].action === 'pong', 'ping is answered with pong to the sender only', out);
};

exports.testStartPin = () => {
    drain();
    const saved = fixtures.siteConfig;
    fixtures.siteConfig = {...saved, startPin: 'Office7'};
    try {
        const start = (session, startPin) => sent(msg(session, {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, screen: newCode(), startPin}), session)[0];
        ok(start('p-remote').errorType === 'wrongStartPin', 'a site with a start PIN starts no game without it', start('p-remote'));
        ok(start('p-remote', 'nope1').errorType === 'wrongStartPin', 'nor with a wrong one');
        const ack = start('p-remote', ' office7 ');
        ok(/^\d{5}$/.test(ack.pin) && ack.created === true, 'the start PIN starts it, upper and lower case the same', ack);
        ok(!JSON.stringify(gamesMap().get(ack.pin)).includes('ffice7'), 'and is not kept with the game', gamesMap().get(ack.pin));

        // guessing: 10 wrong ones in a row, and the site starts no game for a while, not even with the right one
        for (let i = 0; i < 10; i++) {
            start('p-guess', `guess${i}`);
        }
        ok(start('p-guess', 'Office7').errorType === 'startLocked', 'after 10 wrong start PINs, no game starts', start('p-guess', 'Office7'));
        ok(start('p-other', 'Office7').errorType === 'startLocked', 'from any remote control', start('p-other', 'Office7'));
        getMap('com.enonic.app.xphoot.startPinTries').delete('com.enonic.cms.xphoot:s1'); // the lock runs out

        // a running game is controlled with its host PIN only
        const out = msg('p-remote2', {action: 'join', role: 'remote', pin: ack.pin, hostPin: HOST_PIN});
        ok(sent(out, 'p-remote2')[0].pin === ack.pin, 'taking a game over needs no start PIN', out);
    } finally {
        fixtures.siteConfig = saved;
    }
    ok(start2() === true, 'a site without one starts games as before');

    function start2() {
        return sent(msg('p-plain', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, screen: newCode()}), 'p-plain')[0].created === true;
    }
};

exports.testBigScreens = () => {
    drain();
    const code = newCode();
    const pin = sent(msg('b-remote', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, screen: code}), 'b-remote')[0].pin;
    msg('b-alice', {action: 'join', role: 'player', nick: 'alice', pin});

    let out = msg('b-screen', {action: 'join', role: 'screen', screen: 'zzzzzzzz'});
    ok(sent(out, 'b-screen')[0].errorType === 'wrongScreen', 'a code of no game shows nothing', out);
    out = msg('b-screen', {action: 'join', role: 'screen', screen: code.toUpperCase()});
    const [ack, state] = sent(out, 'b-screen');
    ok(ack.pin === pin && ack.name === 'Nerd quiz', 'a big screen shows the game of its code, whatever its case', ack);
    ok(out.some((e) => e.ws === 'addToGroup' && e.group === `${pin}/screen` && e.id === 'b-screen'), 'in the screen group, not the players', out);
    ok(state.action === 'state' && state.state.phase === 'lobby' && state.state.pin === pin
        && JSON.stringify(state.state.players) === '["alice"]' && state.state.remaining === null, 'and is shown the lobby', state);
    ok(remoteStates(out, 'b-remote')[0]?.screens === 1, 'the remote control is told', out);
    out = msg('b-screen2', {action: 'join', role: 'screen', screen: code});
    ok(remoteStates(out, 'b-remote')[0]?.screens === 2, 'any number of big screens can show a game', out);

    out = msg('b-bob', {action: 'join', role: 'player', nick: 'bob', pin});
    ok(JSON.stringify(screens(out, pin)[0]?.players) === '["alice","bob"]', 'the big screens show who joins', out);

    out = close('b-screen2');
    ok(out.some((e) => e.ws === 'removeFromGroup' && e.group === `${pin}/screen` && e.id === 'b-screen2'), 'a big screen leaves its group', out);
    ok(remoteStates(out, 'b-remote')[0]?.screens === 1, 'and the remote control is told', out);

    // the big screen page at the link
    const hostPage = (path) => JSON.parse(JSON.parse(require('/cms/controllers/host/host.js').GET({path}).body).model.config);
    ok(hostPage(`/site/screen/${code.toUpperCase()}`).screen === code, 'the big screen link has the code', hostPage(`/site/screen/${code}`));
    ok(hostPage('/site/screen').screen === '', 'without one, the page asks for it');

    // the game is in its lobby: its QR code comes with the page, which shows it sooner
    const hostModel = (path) => JSON.parse(require('/cms/controllers/host/host.js').GET({path}).body).model;
    const joinQr = hostModel(`/site/screen/${code}`).joinQr;
    ok(joinQr && joinQr.includes('qrcode') && joinQr.includes(`pin=${pin}`) && joinQr.includes('size=600'), 'the lobby\'s QR code is in the page', joinQr);
    ok(hostPage(`/site/screen/${code}`).qrCodeSize === 600, 'the script asks for the same size', hostPage(`/site/screen/${code}`));
    ok(hostModel('/site/screen').joinQr === null && hostModel('/site/screen/zzzzzzzz').joinQr === null, 'not without a game', hostModel('/site/screen'));
    msg('b-remote', {action: 'remote', pin, command: 'go'});
    ok(hostModel(`/site/screen/${code}`).joinQr === null, 'nor once the game has begun');
};

exports.testPlaying = () => {
    drain();
    const pin = startGame('g-remote');
    msg('g-screen', {action: 'join', role: 'screen', screen: gamesMap().get(pin).screen});
    let out = msg('g-remote', {action: 'remote', pin, command: 'go'});
    ok(out.length === 0, 'no starting without players', out);
    msg('g-alice', {action: 'join', role: 'player', nick: 'alice', pin});
    msg('g-bob', {action: 'join', role: 'player', nick: 'bob', pin});

    out = msg('g-alice', {action: 'remote', pin, command: 'go'});
    ok(out.length === 0, 'players cannot drive the game', out);
    out = msg('g-alice', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 0});
    ok(out.length === 0, 'no answers before a question', out);

    out = msg('g-remote', {action: 'remote', pin, command: 'go'});
    const begin = grouped(out, pin)[0];
    ok(begin?.action === 'questBegin' && begin.number === 1 && begin.question.question === 'Q1' && begin.elapsed === 0,
        'Go! sends the first question to the players', out);
    ok(begin.time === 20000, 'with the time to answer it, for the bar on their phones', begin);
    ok(!('answer' in begin.question), 'without its answer', begin);
    let screen = screens(out, pin)[0];
    ok(screen?.phase === 'question' && screen.number === 1 && screen.question.question === 'Q1' && !('answer' in screen.question)
        && screen.remaining > 19000 && screen.remaining <= 20000 && screen.questionTime === 20000 && screen.answered === 0, 'the big screens show it, with its time', screen);
    ok(screen.nextQuestion.question === 'Q2' && !('answer' in screen.nextQuestion), 'and the next one, to fetch its image ahead', screen);
    ok(remoteStates(out, 'g-remote')[0]?.phase === 'question' && remoteStates(out, 'g-remote')[0].canNext === true, 'the remote control too', out);

    // answers: the time comes from the server; a phone's report counts if a little less
    stepStartedAgo(pin, 10000);
    out = msg('g-alice', {action: 'playerAnswer', pin, number: 1, nick: 'bob', answer: 'blue', timeUsed: 0});
    let answer = gamesMap().get(pin).answers.alice;
    ok(answer?.answer === 'blue' && !gamesMap().get(pin).answers.bob, 'a player answers for itself only', gamesMap().get(pin).answers);
    ok(answer.timeUsed >= 7000 && answer.timeUsed <= 7100, 'a faked quick answer counts as at most 3 s less than measured', answer);
    ok(screens(out, pin)[0]?.answered === 1 && !('answers' in screens(out, pin)[0]), 'the big screens show how many answered, not what', out);
    out = msg('g-alice', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 8200});
    answer = gamesMap().get(pin).answers.alice;
    ok(answer.answer === 'red' && answer.timeUsed === 8200, 'a player may change its answer; a time within the measured one is kept', answer);
    out = msg('g-alice', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 60000});
    ok(gamesMap().get(pin).answers.alice.timeUsed < 10100, 'a reported time over the measured time is cut', gamesMap().get(pin).answers);
    for (const bad of ['question', 'green', null]) {
        out = msg('g-bob', {action: 'playerAnswer', pin, number: 1, answer: bad, timeUsed: 1});
        ok(out.length === 0 && !gamesMap().get(pin).answers.bob, `answers the question does not have are dropped: ${bad}`, out);
    }
    out = msg('g-stranger', {action: 'playerAnswer', pin, number: 1, nick: 'bob', answer: 'red', timeUsed: 1});
    ok(out.length === 0, 'answers from outside the game are dropped', out);
    out = msg('g-remote', {action: 'playerAnswer', pin, number: 1, nick: 'bob', answer: 'red', timeUsed: 1});
    ok(out.length === 0, 'the remote control cannot answer', out);

    // everyone has answered: a short grace period, then the question closes
    out = msg('g-bob', {action: 'playerAnswer', pin, number: 1, answer: 'blue', timeUsed: 10000});
    screen = screens(out, pin)[0];
    ok(screen?.closing === true && screen.remaining <= 2000, 'when everyone has answered, the question closes shortly', screen);
    const deadline = grouped(out, pin).find((m) => m.action === 'deadline');
    ok(deadline?.number === 1 && deadline.time === gamesMap().get(pin).step.duration && deadline.time > 10000 && deadline.time <= 12100,
        'and the phones are told the new time: what is gone and 2 s', grouped(out, pin));
    out = msg('g-bob2', {action: 'join', role: 'player', nick: 'bob', pin, reconnectId: 'g-bob'});
    const back = sent(out, 'g-bob2').find((m) => m.action === 'questBegin');
    ok(back?.time === deadline.time, 'a phone back gets the new time too', out);
    ok(back.answer === 'blue', 'and its own answer, still picked', back);
    // just past the new time, well within the question's full time
    const lateBy = deadline.time + 100 - (Date.now() - gamesMap().get(pin).step.startedAt);
    stepStartedAgo(pin, lateBy);
    out = msg('g-bob2', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 1});
    ok(out.length === 0 && gamesMap().get(pin).answers.bob.answer === 'blue', 'once that time is up, no changing the answer, also before the tick', out);
    stepStartedAgo(pin, -lateBy); // back to before the time was up

    // ticks: only the step's, once it is due
    const {step} = gamesMap().get(pin);
    out = msg('g-screen', {action: 'tick', pin, step: step.id});
    ok(grouped(out).length === 0 && sent(out, 'g-screen')[0]?.state.step === step.id, 'a tick before the time is up gets the state back', out);
    out = msg('g-alice', {action: 'tick', pin, step: step.id});
    ok(out.length === 0, 'players do not tick', out);
    stepStartedAgo(pin, 2000);
    out = msg('g-screen', {action: 'tick', pin, step: step.id - 1});
    ok(grouped(out).length === 0, 'nor does a tick for an old step move the game on', out);
    out = msg('g-screen', {action: 'tick', pin, step: step.id});
    const end = grouped(out, pin)[0];
    ok(end?.action === 'questEnd' && end.number === 1 && end.correctAnswer === 'red', 'time up: the players learn the answer', out);
    ok(end.results.alice.points > 500 && end.results.alice.place === 1 && end.results.bob.points === 0 && end.results.bob.place === 2,
        'and how they did', end.results);
    ok(end.results.alice.right === 1 && end.results.alice.streak === 1 && end.results.alice.bestStreak === 1 && end.results.bob.right === 0
        && end.results.alice.previousPlace === null, 'their right answers and streaks; no place before the first question', end.results);
    ok(end.results.alice.ahead === null && end.results.alice.behind?.nick === 'bob' && end.results.alice.behind.gap === end.results.alice.total
        && end.results.bob.ahead?.nick === 'alice' && end.results.bob.behind === null, 'and the nearest player on either side, with the points between', end.results);
    screen = screens(out, pin)[0];
    ok(screen?.phase === 'answers' && screen.question.answer === 'red' && screen.counts.red === 1 && screen.counts.blue === 1,
        'the big screens show the right answer and how many picked each', screen);
    out = msg('g-remote', {action: 'tick', pin, step: step.id});
    ok(grouped(out).length === 0 && remoteStates(out, 'g-remote')[0]?.phase === 'answers', 'a second tick does nothing', out);
    out = msg('g-bob', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 1});
    ok(out.length === 0, 'answers after the question closed are dropped', out);

    out = timeUp(pin, 'g-remote'); // the remote control ticks too, also with no big screen
    screen = screens(out, pin)[0];
    ok(screen?.phase === 'points' && screen.points.alice > 500 && screen.points.bob === 0, 'then the points of the question', screen);
    ok(remoteStates(out, 'g-remote')[0]?.phase === 'scores', 'the remote control shows scores', out);
    const standing = grouped(out, pin)[0];
    ok(standing?.action === 'standing' && standing.number === 1 && standing.results.alice.place === 1 && standing.results.bob.ahead?.nick === 'alice',
        'and the phones where their player stands', out);
    out = timeUp(pin, 'g-screen');
    ok(grouped(out, pin).length === 0, 'the standings bring the phones nothing new', out);
    screen = screens(out, pin)[0];
    ok(screen?.phase === 'standings' && screen.totals.alice === screen.points.alice && screen.previous.alice === undefined,
        'then the standings, moving from the ones before', screen);
    out = msg('g-remote', {action: 'remote', pin, command: 'next'});
    ok(grouped(out, pin)[0]?.action === 'questBegin' && grouped(out, pin)[0].number === 2, 'Next goes on at once: question 2', out);

    out = msg('g-alice', {action: 'playerAnswer', pin, number: 1, answer: 'green', timeUsed: 1000});
    ok(out.length === 0 && !gamesMap().get(pin).answers.alice, 'an answer to an earlier question, kept while offline, does not count', out);
    msg('g-alice', {action: 'playerAnswer', pin, number: 2, answer: 'green', timeUsed: 1000});
    out = msg('g-remote', {action: 'remote', pin, command: 'next'});
    ok(grouped(out, pin)[0]?.action === 'questEnd', 'Next closes the question', out);
    out = msg('g-remote', {action: 'remote', pin, command: 'next'});
    const quizEnd = grouped(out, pin)[0];
    ok(quizEnd?.action === 'quizEnd' && quizEnd.scores.alice > 1000 && quizEnd.scores.bob === 0, 'after the last question, the players get the final scores', out);
    ok(quizEnd.questions === 2 && quizEnd.results.alice.right === 2 && quizEnd.results.alice.bestStreak === 2 && quizEnd.results.alice.previousPlace === 1,
        'and how they did over the game', quizEnd);
    ok(screens(out, pin)[0]?.phase === 'points', 'while the big screens show its points', out);
    const create = out.find((e) => e.content === 'create');
    ok(create?.params.parentPath === '/xphoot/results' && create.params.contentType === 'com.enonic.app.xphoot:gameResult',
        'results are saved in the site results folder', out);
    ok(create.params.data.players[0].nick === 'alice' && create.params.data.players[1].nick === 'bob'
        && create.params.data.players[1].score === 0, 'with everyone who played, highest first', create.params.data);
    ok(out.some((e) => e.content === 'publish' && e.params.keys[0] === 'result1'), 'results are published', out);
    ok(out.some((e) => e.context === 'run' && e.ctx.branch === 'draft' && e.ctx.principals[0] === 'role:system.admin'),
        'results are written as system in draft', out);
    ok(gamesMap().ttls[pin] === 600, 'an ended game is kept briefly for reconnecting players', gamesMap().ttls[pin]);

    out = timeUp(pin, 'g-screen');
    ok(screens(out, pin)[0]?.phase === 'over' && screens(out, pin)[0].remaining === null, 'then the final standings, for good', out);
    ok(remoteStates(out, 'g-remote')[0]?.phase === 'over' && !out.some((e) => e.content === 'create'), 'saved only once', out);
    out = msg('g-remote', {action: 'remote', pin, command: 'next'});
    ok(out.length === 0, 'nothing comes after', out);
    out = msg('g-late', {action: 'join', role: 'player', nick: 'late', pin});
    ok(sent(out, 'g-late')[0].errorType === 'wrongPin', 'an ended game cannot be joined', out);
    out = msg('g-alice2', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'g-alice'});
    ok(sent(out, 'g-alice2')[1]?.action === 'quizEnd', 'but a player back after the end gets the final scores', out);
    ok(gamesMap().ttls[pin] === 600, 'rejoining does not extend an ended game', gamesMap().ttls[pin]);
};

exports.testRemoteControl = () => {
    drain();
    const pin = startGame('rc-remote');
    msg('rc-alice', {action: 'join', role: 'player', nick: 'alice', pin});

    let out = msg('rc-phone', {action: 'join', role: 'remote', pin});
    ok(sent(out, 'rc-phone')[0].errorType === 'wrongHostPin', 'taking a game over needs the host PIN', out);
    out = msg('rc-phone', {action: 'join', role: 'remote', pin: '00000', hostPin: HOST_PIN});
    ok(sent(out, 'rc-phone')[0].errorType === 'wrongPin', 'and a running game', out);
    out = msg('rc-phone', {action: 'join', role: 'remote', pin, hostPin: HOST_PIN.toUpperCase()});
    const [ack, state] = sent(out, 'rc-phone');
    ok(ack.pin === pin && ack.name === 'Nerd quiz' && ack.screen === gamesMap().get(pin).screen && !ack.created,
        'a remote control takes the game over with the host PIN, in any case', ack);
    ok(state.state.phase === 'lobby' && JSON.stringify(state.state.players) === '["alice"]', 'and is told where the game is', state);
    ok(sent(out, 'rc-remote')[0]?.action === 'replaced', 'the one before no longer controls it: one at a time', out);
    out = msg('rc-remote', {action: 'remote', pin, command: 'go'});
    ok(out.length === 0, 'its commands are dropped', out);
    out = msg('rc-phone', {action: 'remote', pin, command: 'quizEnd'});
    ok(out.length === 0, 'unknown commands are dropped', out);
    out = msg('rc-phone', {action: 'remote', pin, command: 'sound'});
    ok(JSON.stringify(grouped(out, `${pin}/screen`)) === JSON.stringify([{action: 'sound', pin}]),
        'Play sound plays the sound of the site\'s theme on the big screens', out);
    ok(grouped(out, pin).length === 0 && sent(out, 'rc-phone').length === 0, 'only there: it changes nothing in the game', out);
    out = msg('rc-remote', {action: 'remote', pin, command: 'sound'});
    ok(out.length === 0, 'not from a replaced remote control', out);

    out = msg('rc-phone', {action: 'remote', pin, command: 'mute'});
    ok(gamesMap().get(pin).muted === true, 'the remote control mutes the game', gamesMap().get(pin));
    ok(screens(out, pin)[0]?.muted === true && remoteStates(out, 'rc-phone')[0]?.muted === true,
        'all its big screens, and its button shows it', out);
    ok(grouped(out, pin).length === 0, 'phones play no sound: they are not told', out);
    out = msg('rc-phone', {action: 'remote', pin, command: 'sound'});
    ok(out.length === 0, 'muted, the big screens play no sound either', out);
    out = msg('rc-phone', {action: 'remote', pin, command: 'mute'});
    ok(screens(out, pin)[0]?.muted === false && remoteStates(out, 'rc-phone')[0]?.muted === false, 'and turns the sound on again', out);

    out = close('rc-phone');
    ok(gamesMap().get(pin).remote === null, 'when the remote control goes, the game waits for another', gamesMap().get(pin));
    out = msg('rc-back', {action: 'join', role: 'remote', pin, hostPin: HOST_PIN});
    ok(sent(out, 'rc-back')[0].pin === pin && sent(out, 'rc-back').length === 2, 'and takes one back', out);

    for (let i = 0; i < 8; i++) { // with the one without a PIN: 9 wrong ones
        msg('rc-guess', {action: 'join', role: 'remote', pin, hostPin: `guess${i}`});
    }
    out = msg('rc-back2', {action: 'join', role: 'remote', pin, hostPin: HOST_PIN});
    ok(sent(out, 'rc-back2')[0].pin === pin, 'the right PIN still works after 9 wrong ones', out);
    msg('rc-guess', {action: 'join', role: 'remote', pin, hostPin: 'guess9'});
    out = msg('rc-back3', {action: 'join', role: 'remote', pin, hostPin: HOST_PIN});
    ok(sent(out, 'rc-back3')[0].errorType === 'locked', 'after 10 wrong ones, no more remote controls', out);
};

exports.testRemovePlayer = () => {
    drain();
    const pin = startGame('k-remote');
    msg('k-alice', {action: 'join', role: 'player', nick: 'alice', pin});
    msg('k-troll0', {action: 'join', role: 'player', nick: 'troll', pin});
    msg('k-troll', {action: 'join', role: 'player', nick: 'troll', pin, reconnectId: 'k-troll0'});

    let out = msg('k-alice', {action: 'remote', pin, command: 'remove', nick: 'troll'});
    ok(out.length === 0 && gamesMap().get(pin).nicks.includes('troll'), 'only the remote control can remove a player', out);

    out = msg('k-remote', {action: 'remote', pin, command: 'remove', nick: 'troll'});
    ok(sent(out, 'k-troll')[0]?.action === 'removed', 'the removed player is told', out);
    ok(out.some((e) => e.ws === 'removeFromGroup' && e.id === 'k-troll' || e.event && e.data.op === 'remove' && e.data.value === 'k-troll'),
        'and leaves the game group', out);
    ok(!gamesMap().get(pin).nicks.includes('troll'), 'the nick is no longer in the game', gamesMap().get(pin));
    ok(JSON.stringify(remoteStates(out, 'k-remote')[0]?.players) === '["alice"]', 'nor on the remote control', out);

    out = msg('k-troll2', {action: 'join', role: 'player', nick: 'troll', pin, reconnectId: 'k-troll'});
    ok(sent(out, 'k-troll2')[0]?.errorType === 'removed', 'it cannot rejoin with its old session', out);
    out = msg('k-troll3', {action: 'join', role: 'player', nick: 'troll', pin, reconnectId: 'k-troll0'});
    ok(sent(out, 'k-troll3')[0]?.errorType === 'removed', 'nor with the one before that', out);
    out = msg('k-new', {action: 'join', role: 'player', nick: 'troll', pin});
    ok(sent(out, 'k-new')[0]?.nick === 'troll', 'the nick is free for someone else', out);

    msg('k-remote', {action: 'remote', pin, command: 'go'});
    out = msg('k-remote', {action: 'remote', pin, command: 'remove', nick: 'alice'});
    ok(gamesMap().get(pin).nicks.includes('alice'), 'no removing once the game has started', out);
};

exports.testAvatars = () => {
    drain();
    const photo = `data:image/jpeg;base64,/9j/4AAQSkZJRg${'A'.repeat(200)}==`;
    const avatars = getMap('com.enonic.app.xphoot.avatars');
    const code = newCode();
    const pin = sent(msg('a-remote', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, screen: code}), 'a-remote')[0].pin;
    const photos = (entries, to) => (to ? sent(entries, to) : grouped(entries, `${pin}/screen`)).filter((m) => m.action === 'avatar');

    let out = msg('a-alice', {action: 'join', role: 'player', nick: 'alice', pin, avatar: photo});
    ok(sent(out, 'a-alice')[0].nick === 'alice', 'a player joins with a photo', out);
    ok(avatars.get(`${pin}/alice`) === photo && avatars.ttls[`${pin}/alice`] === 21600, 'the photo is kept with a TTL, apart from the game', avatars);
    ok(!JSON.stringify(gamesMap().get(pin)).includes('base64'), 'not in the game record', gamesMap().get(pin));
    ok(JSON.stringify(photos(out, 'a-remote')) === JSON.stringify([{action: 'avatar', pin, nick: 'alice', avatar: photo}]),
        'the remote control gets it', out);

    const screen = msg('a-screen', {action: 'join', role: 'screen', screen: code});
    ok(JSON.stringify(photos(screen, 'a-screen').map((m) => m.nick)) === '["alice"]', 'a big screen that joins gets the photos there are', screen);
    out = msg('a-bob', {action: 'join', role: 'player', nick: 'bob', pin, avatar: photo});
    ok(photos(out).length === 1 && photos(out)[0].nick === 'bob', 'and those of players who join later', out);
    const takeOver = msg('a-remote2', {action: 'join', role: 'remote', pin, hostPin: HOST_PIN});
    ok(photos(takeOver, 'a-remote2').length === 2, 'as does a remote control that takes over', takeOver);

    for (const bad of ['data:image/png;base64,iVBORw0KGgo=', 'data:image/jpeg;base64,PHN2Zz4=', 'javascript:alert(1)',
        `data:image/jpeg;base64,/9j/${'A'.repeat(33000)}`, 'data:image/jpeg;base64,/9j/<script>', {src: photo}, 42]) {
        out = msg('a-carol', {action: 'join', role: 'player', nick: 'carol', pin, avatar: bad});
        ok(!avatars.get(`${pin}/carol`) && photos(out).length === 0, 'only a JPEG data URL that is not too big is a photo', [String(bad).substring(0, 40), out]);
        msg('a-remote2', {action: 'remote', pin, command: 'remove', nick: 'carol'});
    }
    out = msg('a-carol', {action: 'join', role: 'player', nick: 'carol', pin});
    ok(sent(out, 'a-carol')[0].nick === 'carol' && photos(out).length === 0, 'a photo is up to the player', out);

    out = msg('a-alice2', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'a-alice', avatar: `data:image/jpeg;base64,/9j/${'B'.repeat(40)}`});
    ok(avatars.get(`${pin}/alice`) === photo && photos(out).length === 0, 'rejoining keeps the photo of the first join', out);

    msg('a-remote2', {action: 'remote', pin, command: 'remove', nick: 'bob'});
    ok(!avatars.get(`${pin}/bob`), 'a removed player\'s photo is gone', avatars);
    out = msg('a-remote2', {action: 'remote', pin, command: 'remove', nick: 'alice'});
    ok(JSON.stringify(photos(out)) === JSON.stringify([{action: 'avatar', pin, nick: 'alice', avatar: null}])
        && photos(out, 'a-remote2')[0]?.avatar === null, 'the big screens and the remote control drop the photo of a removed player', out);
    out = msg('a-bob2', {action: 'join', role: 'player', nick: 'bob', pin});
    ok(!avatars.get(`${pin}/bob`), 'someone else with the nick does not get it', avatars);
};

exports.testReconnecting = () => {
    drain();
    const pin = startGame('r-remote');
    msg('r-alice', {action: 'join', role: 'player', nick: 'alice', pin});
    msg('r-bob', {action: 'join', role: 'player', nick: 'bob', pin});
    msg('r-remote', {action: 'remote', pin, command: 'go'});

    let out = msg('r-alice2', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'r-alice'});
    ok(sent(out, 'r-alice2')[0].sessionId === 'r-alice2', 'a player reconnects with its old session', out);
    ok(sent(out, 'r-alice2')[1]?.action === 'questBegin' && sent(out, 'r-alice2')[1].number === 1, 'and gets the open question again', out);
    ok(!('answer' in sent(out, 'r-alice2')[1]), 'with no answer before it has given one', sent(out, 'r-alice2'));
    ok(grouped(out).length === 0 && remoteStates(out, 'r-remote').length === 0, 'nobody is told twice', out);
    out = msg('r-bob2', {action: 'join', role: 'player', nick: 'imposter', pin, reconnectId: 'r-bob'});
    ok(sent(out, 'r-bob2')[0].nick === 'bob', 'a rejoining player keeps its nick', out);
    // the reply to the reconnect got lost: the phone tries again with the session it had
    out = msg('r-alice2b', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'r-alice'});
    ok(sent(out, 'r-alice2b')[0].nick === 'alice' && sent(out, 'r-alice2b')[0].sessionId === 'r-alice2b',
        'a reconnect can be tried again with the same session', out);
    out = msg('r-eve', {action: 'join', role: 'player', nick: 'bob', pin, reconnectId: 'r-alice2'});
    ok(sent(out, 'r-eve')[0].errorType === 'wrongNick', 'a session the player has moved on from cannot be reused', out);

    msg('r-alice2b', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 1000});
    msg('r-remote', {action: 'remote', pin, command: 'next'});
    out = msg('r-alice3', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'r-alice2b'});
    const missed = sent(out, 'r-alice3')[1];
    ok(missed?.action === 'questEnd' && missed.number === 1 && missed.correctAnswer === 'red' && missed.results.alice.points > 0,
        'a player back after the question closed gets its result', sent(out, 'r-alice3'));
    ok(missed.answer === 'red', 'judged by the answer it gave, which a reloaded phone does not know', missed);
    ok(sent(out, 'r-alice3').length === 2, 'only that while the big screens show the answers', sent(out, 'r-alice3'));
    msg('r-remote', {action: 'remote', pin, command: 'next'});
    out = msg('r-alice4', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'r-alice3'});
    const back = sent(out, 'r-alice4');
    ok(back[1]?.action === 'questEnd' && back[2]?.action === 'standing' && back[2].results.alice.points > 0,
        'and its standing too once they show the scores', back);
    out = msg('r-dave', {action: 'join', role: 'player', nick: 'dave', pin});
    ok(sent(out, 'r-dave').length === 1, 'a new player gets no old result', out);

    msg('r-remote', {action: 'remote', pin, command: 'next'});
    out = msg('r-remote', {action: 'remote', pin, command: 'next'});
    ok(grouped(out, pin)[0]?.number === 2, 'question 2', out);
    out = msg('r-erin', {action: 'join', role: 'player', nick: 'erin', pin});
    ok(sent(out, 'r-erin')[1]?.number === 2, 'a player joining mid-question gets it', out);

    // a big screen back after a reload: shown where the game is
    out = msg('r-screen', {action: 'join', role: 'screen', screen: gamesMap().get(pin).screen});
    const state = sent(out, 'r-screen')[1].state;
    ok(state.phase === 'question' && state.number === 2 && state.remaining > 19000 && state.remaining <= 20000,
        'a big screen joining mid-question shows it, with the time left', state);
};

exports.testAnswerAck = () => {
    drain();
    const pin = startGame('c-remote');
    msg('c-alice', {action: 'join', role: 'player', nick: 'alice', pin});
    msg('c-bob', {action: 'join', role: 'player', nick: 'bob', pin});
    msg('c-remote', {action: 'remote', pin, command: 'go'});

    let out = msg('c-alice', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 1000});
    ok(JSON.stringify(sent(out, 'c-alice')) === JSON.stringify([{action: 'answerAck', pin, number: 1, answer: 'red'}]),
        'the server confirms an answer to the player only', out);
    const first = gamesMap().get(pin).answers.alice;
    stepStartedAgo(pin, 3000);
    out = msg('c-alice', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 4000});
    ok(sent(out, 'c-alice')[0]?.action === 'answerAck' && grouped(out).length === 0,
        'the same answer sent again, e.g. after a lost confirmation, is confirmed again', out);
    ok(JSON.stringify(gamesMap().get(pin).answers.alice) === JSON.stringify(first), 'and keeps the time of the first', gamesMap().get(pin).answers);
    out = msg('c-bob', {action: 'playerAnswer', pin, number: 1, answer: 'orange', timeUsed: 1000});
    ok(out.length === 0, 'no confirmation for an answer the server did not take', out);

    // a reconnect replaces the session: the one before cannot answer for the player any more
    msg('c-alice2', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'c-alice'});
    out = msg('c-alice', {action: 'playerAnswer', pin, number: 1, answer: 'blue', timeUsed: 1000});
    ok(out.length === 0 && gamesMap().get(pin).answers.alice.answer === 'red', 'an answer from a replaced session does not count', out);
    out = msg('c-alice2', {action: 'playerAnswer', pin, number: 1, answer: 'blue', timeUsed: 1000});
    ok(sent(out, 'c-alice2')[0]?.answer === 'blue' && gamesMap().get(pin).answers.alice.answer === 'blue', 'the current one does', out);

    out = msg('c-remote', {action: 'remote', pin, command: 'next'});
    const {results} = grouped(out, pin)[0];
    ok(results.alice.answer === 'blue' && results.bob.answer === null, 'the results say which answer the server has from each player', results);
    out = msg('c-alice2', {action: 'playerAnswer', pin, number: 1, answer: 'blue', timeUsed: 1000});
    ok(sent(out, 'c-alice2')[0]?.answer === 'blue' && grouped(out).length === 0, 'an answer the server has is confirmed also after the question closed', out);
    out = msg('c-bob', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 1000});
    ok(out.length === 0 && !gamesMap().get(pin).answers.bob, 'but a new one is too late', out);
};

exports.testRevisions = () => {
    drain();
    const pin = startGame('v-remote');
    const code = gamesMap().get(pin).screen;
    const joined = msg('v-screen', {action: 'join', role: 'screen', screen: code});
    let revision = sent(joined, 'v-screen')[1].state.revision;
    ok(Number.isInteger(revision) && revision > 0, 'a state has the revision of the game', sent(joined, 'v-screen'));
    const steps = [
        () => msg('v-alice', {action: 'join', role: 'player', nick: 'alice', pin}),
        () => msg('v-remote', {action: 'remote', pin, command: 'go'}),
        () => msg('v-alice', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 0}),
        () => msg('v-remote', {action: 'remote', pin, command: 'pause'})
    ];
    for (const step of steps) {
        const out = step();
        const screen = screens(out, pin)[0];
        const remote = remoteStates(out, 'v-remote')[0];
        ok(screen.revision > revision && remote.revision === screen.revision,
            'every change has a higher one, for the big screens and the remote control alike, so they can drop a state that comes late', [revision, out]);
        revision = screen.revision;
    }
    const out = msg('v-screen', {action: 'tick', pin, step: gamesMap().get(pin).step.id});
    ok(sent(out, 'v-screen')[0]?.state.revision === revision, 'a state sent again has the same one', out);
};

exports.testScreenCodeReserved = () => {
    drain();
    const screensMap = getMap('com.enonic.app.xphoot.screens');
    // another remote control is making a game with the code right now
    screensMap.set({key: 'held0001', value: '-', ttlSeconds: 60});
    let out = msg('h-remote', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, screen: 'held0001'});
    ok(sent(out, 'h-remote')[0].errorType === 'notConnected', 'a code held for a game being made is not given to another', out);
    out = msg('h-screen', {action: 'join', role: 'screen', screen: 'held0001'});
    ok(sent(out, 'h-screen')[0].errorType === 'wrongScreen', 'and shows no game yet', out);
    const pin = startGame('h-remote2');
    ok(/^\d{5}$/.test(screensMap.get(gamesMap().get(pin).screen)), 'once made, the code leads to the game', screensMap.get(gamesMap().get(pin).screen));
};

exports.testResultsRepository = () => {
    drain();
    const pin = startGame('o-remote');
    ok(gamesMap().get(pin).repository === 'com.enonic.cms.xphoot', 'a game keeps the project it was started in', gamesMap().get(pin));
    const other = {repository: 'com.enonic.cms.other', branch: 'master'};
    msg('o-screen', {action: 'join', role: 'screen', screen: gamesMap().get(pin).screen}, other);
    msg('o-alice', {action: 'join', role: 'player', nick: 'alice', pin}, other);
    msg('o-remote', {action: 'remote', pin, command: 'go'});
    msg('o-alice', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 0}, other);
    // the big screen from another project's site moves the game on to its end: each step's time is up
    let out = [];
    for (let i = 0; i < 20 && !gamesMap().get(pin).ended; i++) {
        const {step} = gamesMap().get(pin);
        stepStartedAgo(pin, step.duration);
        out = out.concat(msg('o-screen', {action: 'tick', pin, step: step.id}, other));
    }
    ok(out.some((e) => e.content === 'create'), 'the big screen ends the game, and its results are saved', out);
    const runs = out.filter((e) => e.context === 'run' && e.ctx.branch === 'draft');
    ok(runs.length > 0 && runs.every((e) => e.ctx.repository === 'com.enonic.cms.xphoot'), 'in the project the game was started in', runs);
};

exports.testPause = () => {
    drain();
    const pin = startGame('z-remote');
    msg('z-alice', {action: 'join', role: 'player', nick: 'alice', pin});
    let out = msg('z-remote', {action: 'remote', pin, command: 'pause'});
    ok(out.length === 0, 'the lobby waits anyway: nothing to pause', out);
    msg('z-remote', {action: 'remote', pin, command: 'go'});
    stepStartedAgo(pin, 4000);

    out = msg('z-remote', {action: 'remote', pin, command: 'pause'});
    ok(grouped(out, pin)[0]?.action === 'pause' && grouped(out, pin)[0].number === 1, 'the pause goes to the phones', out);
    ok(screens(out, pin).length === 0 || screens(out, pin)[0].paused === true, 'and the big screens', out);
    ok(remoteStates(out, 'z-remote')[0]?.paused === true, 'and the remote control', out);

    out = msg('z-alice', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 100});
    ok(!gamesMap().get(pin).answers.alice, 'no answers while paused', out);
    const {step} = gamesMap().get(pin);
    stepStartedAgo(pin, 60000);
    out = msg('z-remote', {action: 'tick', pin, step: step.id});
    ok(grouped(out).length === 0, 'a paused step does not end', out);
    stepStartedAgo(pin, -60000);

    // a phone back while paused gets the question, the time gone before the pause, and the pause
    out = msg('z-alice2', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'z-alice'});
    const begin = sent(out, 'z-alice2').find((m) => m.action === 'questBegin');
    ok(begin && begin.elapsed >= 4000 && begin.elapsed < 4500 && begin.time > 0, 'catch-up counts the time up to the pause', begin);
    ok(sent(out, 'z-alice2').some((m) => m.action === 'pause'), 'and says it is paused', out);

    // paused a while: the clock goes on from where it stopped
    gamesMap().modify({key: pin, ttlSeconds: 21600, func: (game) => ({
        ...game, step: {...game.step, pausedAt: game.step.pausedAt - 30000, startedAt: game.step.startedAt - 30000}
    })});
    out = msg('z-remote', {action: 'remote', pin, command: 'pause'});
    ok(grouped(out, pin)[0]?.action === 'resume', 'the resume goes to the phones', out);
    msg('z-alice2', {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 999999});
    const answer = gamesMap().get(pin).answers.alice;
    ok(answer && answer.timeUsed >= 4000 && answer.timeUsed < 4500, 'the paused time does not count', answer);
    out = msg('z-remote', {action: 'remote', pin, command: 'next'});
    ok(grouped(out, pin)[0]?.action === 'questEnd', 'everyone answered: Next', out);
};

exports.testUserInput = () => {
    drain();
    const nick = require('/lib/xphoot/nick.js');
    ok(nick.normalize('  al​ice‮  ') === 'alice', 'zero-width and bidi characters are dropped');
    ok(nick.normalize('a\tb\n c') === 'a b c', 'line breaks and tabs become single spaces');
    ok(nick.normalize('Z̵̶̷̸o') === 'Z̵̶o', 'at most two combining marks on a letter');
    ok(nick.normalize('\u{1F469}‍\u{1F680}') === '\u{1F469}‍\u{1F680}', 'joiner inside emoji kept');
    ok(nick.normalize('‍x‍') === 'x', 'joiner at the ends dropped');
    ok(nick.normalize('al\u200Dice') === 'alice', 'a joiner between letters dropped: alice and al\u200Dice look the same');
    ok(nick.normalize('\u{1F469}\u200Dx\u200D\u{1F680}') === '\u{1F469}x\u{1F680}', 'and next to an emoji, but not between two');
    ok(nick.normalize('\u{1F469}\u{1F3FD}\u200D\u{1F680}') === '\u{1F469}\u{1F3FD}\u200D\u{1F680}', 'kept after a skin tone');
    ok(nick.normalize('\u2764\uFE0F\u200D\u{1F525}') === '\u2764\uFE0F\u200D\u{1F525}', 'and after an emoji style');
    ok(nick.normalize('\u{1F600}'.repeat(30)) === '\u{1F600}'.repeat(20), 'at most 20 characters, emoji count once');
    ok(nick.normalize('é') === 'é', 'composed form');
    ok(nick.normalize(null) === '' && nick.normalize({}) === '[object Object]', 'anything becomes text');
    ok(nick.key('Ａｌｉｃｅ') === nick.key('alice'), 'fullwidth and case are the same nick');

    const pin = startGame('u-remote');
    let out = msg('u1', {action: 'join', role: 'player', nick: 'alice', pin});
    out = msg('u2', {action: 'join', role: 'player', nick: 'ALICE', pin});
    ok(sent(out, 'u2')[0].errorType === 'wrongNick', 'a nick that looks the same is taken', out);
    out = msg('u3', {action: 'join', role: 'player', nick: 'al​ice', pin});
    ok(sent(out, 'u3')[0].errorType === 'wrongNick', 'so is one with a hidden character', out);
    out = msg('u4', {action: 'join', role: 'player', nick: '​‮', pin});
    ok(sent(out, 'u4')[0].errorType === 'wrongNick', 'nothing visible is no nick', out);
    for (const [session, name] of [['u5', '__proto__'], ['u6', 'constructor'], ['u7', 'toString']]) {
        out = msg(session, {action: 'join', role: 'player', nick: name, pin});
        ok(sent(out, session)[0].nick === name, `"${name}" is a nick like any other`, out);
    }
    ok(gamesMap().get(pin).nicks.join() === 'alice,__proto__,constructor,toString', 'all joined', gamesMap().get(pin));

    for (const bad of [' 1234', '123456', '12a45', '1e4', -1, true, {}, [pin]]) {
        out = msg('u8', {action: 'join', role: 'player', nick: 'zed', pin: bad});
        ok(sent(out, 'u8')[0].errorType === 'wrongPin', `pin ${JSON.stringify(bad)} is refused`, out);
    }
    for (const bad of [{}, 'x', null]) {
        out = msg('u-remote', {action: 'tick', pin, step: bad});
        ok(grouped(out).length === 0, `tick ${JSON.stringify(bad)} moves nothing`, out);
    }

    const raw = (session, message) => {
        hub.webSocketEvent({type: 'message', session: {id: session}, data: WS_DATA, message});
        return drain();
    };
    ok(raw('u9', 'not json').length === 0 && raw('u9', 'null').length === 0 && raw('u9', '"join"').length === 0,
        'messages that are no objects are ignored');
    const huge = JSON.stringify({action: 'join', role: 'player', nick: 'big', pin, pad: 'x'.repeat(70000)});
    ok(raw('u9', huge).length === 0, 'oversized messages are ignored');

    // odd nicks score like any other
    msg('u-remote', {action: 'remote', pin, command: 'go'});
    for (const session of ['u1', 'u5', 'u6', 'u7']) {
        msg(session, {action: 'playerAnswer', pin, number: 1, answer: 'red', timeUsed: 0});
    }
    out = msg('u-remote', {action: 'remote', pin, command: 'next'});
    const results = grouped(out, pin)[0]?.results;
    ok(results && Object.keys(results).join() === 'alice,__proto__,constructor,toString'
        && Object.values(results).every((r) => r.points > 900 && r.place === 1), 'odd nicks keep their scores', results);
};

exports.testCluster = () => {
    drain();
    // the remote control, the big screens and the players may be connected to different nodes
    let out = msg('cl-remote', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, screen: newCode()});
    const {pin} = sent(out, 'cl-remote')[0];
    ok(out.some((e) => e.ws) && !out.some((e) => e.event), 'the answer to the sender stays on its node', out);
    out = msg('cl-player', {action: 'join', role: 'player', nick: 'remy', pin});
    const relayed = out.filter((e) => e.event === 'com.enonic.app.xphoot.websocket');
    ok(relayed.some((e) => e.distributed === true && e.data.op === 'send' && e.data.target === 'cl-remote'
        && JSON.parse(e.data.value).action === 'remoteState'), 'a message to the remote control goes to every node', out);
    ok(relayed.some((e) => e.data.op === 'group' && e.data.target === `${pin}/screen`), 'and to the big screens', out);
    ok(sent(out, 'cl-remote')[0].action === 'remoteState', 'and is sent here too, in case it is on this node', out);
    // the remote control removes a player connected to another node
    msg('cl-player2', {action: 'join', role: 'player', nick: 'rita', pin});
    const removal = msg('cl-remote', {action: 'remote', pin, command: 'remove', nick: 'rita'});
    ok(removal.some((e) => e.event && e.data.op === 'remove' && e.data.target === pin && e.data.value === 'cl-player2')
        && removal.some((e) => e.event && e.data.op === 'send' && e.data.target === 'cl-player2'),
        'the node of the player hears of it, and takes the player out of the game group', removal);

    out = msg('cl-remote', {action: 'remote', pin, command: 'go'});
    ok(out.some((e) => e.event && e.data.op === 'group' && e.data.target === pin), 'a message to all the players goes to every node too', out);

    require('/lib/xphoot/relay.js').listen();
    const {callback, type, localOnly} = eventListeners[eventListeners.length - 1];
    ok(type === 'custom.com.enonic.app.xphoot.websocket' && localOnly === false, 'the listener hears the whole cluster', type);
    const data = {op: 'group', target: pin, value: JSON.stringify({action: 'question', pin})};
    callback({type, localOrigin: true, distributed: true, data});
    ok(drain().length === 0, 'what this node relayed, it has already done');
    callback({type, localOrigin: false, distributed: true, data});
    let done = drain();
    ok(done.length === 1 && done[0].ws === 'group' && done[0].group === pin && done[0].msg.action === 'question',
        'what another node relays is done here, and not relayed again', done);
    for (const [op, ws] of [['send', 'send'], ['remove', 'removeFromGroup']]) {
        callback({type, localOrigin: false, distributed: true, data: {op, target: op === 'send' ? 's1' : pin, value: op === 'send' ? '{}' : 's1'}});
        done = drain();
        ok(done.length === 1 && done[0].ws === ws, `relayed ${op}`, done);
    }
};
