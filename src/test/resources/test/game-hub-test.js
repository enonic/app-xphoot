const {drain, getMap, ok, eventListeners} = require('/test/mocks.js');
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
const grouped = (entries) => entries.filter((e) => e.ws === 'group');
const gamesMap = () => getMap('com.enonic.app.xphoot.games');

const KEY = 'abcdefghijklmnopqrstuv'; // a host key: 22 base64url characters
const HOST_PIN = 'Quiz42'; // the PIN a host picks for its game

/** Starts a game of g1 with a host and returns its pin. */
const hostGame = (host, hostKey = KEY) =>
    sent(msg(host, {action: 'join', role: 'host', gameId: 'g1', hostKey, hostPin: HOST_PIN}), host)[0].pin;

/** Pretends the open question started some time ago. */
const questionStartedAgo = (pin, ms) => gamesMap().modify({
    key: pin, ttlSeconds: 21600, func: (game) => ({...game, current: {...game.current, startedAt: Date.now() - ms}})
});

exports.testHandshake = () => {
    const handshake = hub.get({webSocket: {}});
    ok(handshake.webSocket.data.repository === 'com.enonic.cms.xphoot' && handshake.webSocket.data.branch === 'master',
        'handshake keeps repository and branch', handshake);
    ok(hub.get({}).status === 404, 'no websocket: 404');
    drain();
};

exports.testHostingAndJoining = () => {
    drain();
    let out = msg('m1', {action: 'join', role: 'host', gameId: 'g1', hostPin: HOST_PIN});
    const ack = sent(out, 'm1')[0];
    ok(ack && typeof ack.pin === 'string' && /^\d{5}$/.test(ack.pin), 'host gets joinAck with a 5 digit string pin', ack);
    ok(ack.game.questions.length === 2 && ack.game.name === 'Nerd quiz', 'host gets the game with its questions', ack);
    const {pin} = ack;

    out = msg('m2', {action: 'join', role: 'host', gameId: 'notagame', hostPin: HOST_PIN});
    ok(sent(out, 'm2')[0].error === 'Game not found', 'unknown game is rejected', out);
    out = msg('m3', {action: 'join', role: 'host', gameId: 'g2', hostPin: HOST_PIN});
    ok(sent(out, 'm3')[0].game.questions.length === 1, 'single-question game becomes a list', out);

    out = msg('p1', {action: 'join', role: 'player', nick: 'alice', pin: Number(pin)});
    ok(sent(out, 'p1')[0].nick === 'alice' && sent(out, 'p1')[0].pin === pin, 'player joins, pin sent as number', out);
    ok(sent(out, 'm1')[0]?.action === 'playerJoined', 'host is told about the player', out);
    out = msg('p2', {action: 'join', role: 'player', nick: 'alice', pin});
    ok(sent(out, 'p2')[0].errorType === 'wrongNick', 'taken nick is rejected', out);
    out = msg('p2', {action: 'join', role: 'player', nick: 'bob', pin});
    ok(sent(out, 'p2')[0].nick === 'bob', 'second player joins', out);
    out = msg('p3', {action: 'join', role: 'player', nick: 'carol', pin: '99999'});
    ok(sent(out, 'p3')[0].errorType === 'wrongPin', 'wrong pin is rejected', out);
    out = msg('p3', {action: 'join', role: 'player', nick: '   ', pin});
    ok(sent(out, 'p3')[0].errorType === 'wrongNick', 'empty nick is rejected', out);
    out = msg('p1', {action: 'KeepAlive'});
    ok(out.length === 0, 'unknown actions are ignored', out);
    out = msg('p1', {action: 'ping'});
    ok(out.length === 1 && sent(out, 'p1')[0].action === 'pong', 'ping is answered with pong to the sender only', out);
};

exports.testAnswers = () => {
    drain();
    const pin = hostGame('a-host');
    msg('a-alice', {action: 'join', role: 'player', nick: 'alice', pin});
    msg('a-bob', {action: 'join', role: 'player', nick: 'bob', pin});

    let out = msg('a-alice', {action: 'questBegin', pin, question: {question: 'fake'}});
    ok(grouped(out).length === 0, 'player cannot drive the game', out);
    out = msg('a-alice', {action: 'playerAnswer', pin, answer: 'red', timeUsed: 0});
    ok(sent(out, 'a-host').length === 0, 'no answers before a question', out);

    out = msg('a-host', {action: 'questBegin', pin, number: 1, question: {question: 'Q1', red: 'A', blue: 'B'}});
    ok(grouped(out).length === 1 && grouped(out)[0].group === pin, 'host question goes to the group', out);
    ok(grouped(out)[0].msg.number === 1, "question keeps the host's number", out);

    questionStartedAgo(pin, 10000);
    out = msg('a-alice', {action: 'playerAnswer', pin, nick: 'alice', answer: 'red', timeUsed: 8200});
    let fwd = sent(out, 'a-host')[0];
    ok(fwd?.answer === 'red' && fwd.nick === 'alice' && fwd.number === 1, 'answer is forwarded to the host', out);
    ok(fwd.timeUsed === 8200, 'reported time within the measured time is kept', fwd);
    out = msg('a-alice', {action: 'playerAnswer', pin, nick: 'bob', answer: 'blue', timeUsed: 0});
    fwd = sent(out, 'a-host')[0];
    ok(fwd?.nick === 'alice', 'a player cannot answer for another', fwd);
    ok(fwd.timeUsed >= 7000 && fwd.timeUsed <= 7100, 'a faked quick answer counts as at most 3 s less than measured', fwd);
    out = msg('a-alice', {action: 'playerAnswer', pin, answer: 'blue', timeUsed: 60000});
    fwd = sent(out, 'a-host')[0];
    ok(fwd?.timeUsed >= 10000 && fwd.timeUsed < 10100, 'a reported time over the measured time is cut', fwd);

    out = msg('a-alice', {action: 'playerAnswer', pin, answer: 'question', timeUsed: 1});
    ok(sent(out, 'a-host').length === 0, 'only colour answers are passed on', out);
    out = msg('a-alice', {action: 'playerAnswer', pin, answer: 'green', timeUsed: 1});
    ok(sent(out, 'a-host').length === 0, 'answers the question does not have are dropped', out);
    out = msg('a-stranger', {action: 'playerAnswer', pin, nick: 'alice', answer: 'red', timeUsed: 1});
    ok(sent(out, 'a-host').length === 0, 'answers from outside the game are dropped', out);
    out = msg('a-host', {action: 'playerAnswer', pin, nick: 'alice', answer: 'red', timeUsed: 1});
    ok(sent(out, 'a-host').length === 0, 'the host cannot answer', out);

    out = msg('a-host', {action: 'questEnd', pin, correctAnswer: 'blue'});
    ok(grouped(out)[0].msg.number === 1, 'questEnd is numbered', out);
    out = msg('a-bob', {action: 'playerAnswer', pin, answer: 'red', timeUsed: 1});
    ok(sent(out, 'a-host').length === 0, 'answers after the question closed are dropped', out);
};

exports.testReconnecting = () => {
    drain();
    const pin = hostGame('r-host');
    msg('r-alice', {action: 'join', role: 'player', nick: 'alice', pin});
    msg('r-bob', {action: 'join', role: 'player', nick: 'bob', pin});
    msg('r-host', {action: 'questBegin', pin, number: 1, question: {question: 'Q1', red: 'A', blue: 'B'}});

    let out = msg('r-alice2', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'r-alice'});
    ok(sent(out, 'r-alice2')[0].sessionId === 'r-alice2', 'player reconnects with its old session', out);
    ok(sent(out, 'r-host').length === 0, 'host is not told twice', out);

    out = close('r-host');
    ok(out.some((e) => e.ws === 'removeFromGroup'), 'host leaving keeps the game', out);
    out = msg('r-bob', {action: 'playerAnswer', pin, answer: 'blue', timeUsed: 1});
    ok(out.length === 0, 'answers while the host is away are dropped', out);
    out = msg('r-thief', {action: 'join', role: 'host', gameId: 'g1', pin, hostPin: HOST_PIN});
    ok(sent(out, 'r-thief')[0].pin !== pin, 'without the host key, nobody takes the game over', out);
    out = msg('r-thief2', {action: 'join', role: 'host', gameId: 'g1', pin, hostKey: 'ABCDEFGHIJKLMNOPQRSTUV', hostPin: HOST_PIN});
    ok(sent(out, 'r-thief2')[0].pin !== pin, 'nor with another key', out);
    out = msg('r-host2', {action: 'join', role: 'host', gameId: 'g1', pin, hostKey: KEY});
    ok(sent(out, 'r-host2')[0].pin === pin, 'host reconnects to the same pin', out);
    const rejoined = sent(out, 'r-host2')[0];
    ok(JSON.stringify(rejoined.players) === '["alice","bob"]', 'the host gets everyone who joined', rejoined);
    ok(rejoined.current?.number === 1 && rejoined.current.open === true && rejoined.current.paused === false
        && rejoined.current.elapsed >= 0, 'and where the game is', rejoined);
    out = msg('r-new-host', {action: 'join', role: 'host', gameId: 'g1', hostPin: HOST_PIN});
    ok(!('players' in sent(out, 'r-new-host')[0]), 'a new game has nothing to catch up on', out);
    ok(gamesMap().ttls[pin] === 21600, 'game is in the shared map with a TTL', gamesMap().ttls[pin]);
    ok(getMap('com.enonic.app.xphoot.sessions').ttls['r-bob'] === 21600, 'sessions expire too');

    out = msg('r-other', {action: 'join', role: 'host', gameId: 'g2', pin, hostKey: KEY, hostPin: HOST_PIN});
    ok(sent(out, 'r-other')[0].pin !== pin, 'another quiz cannot take over the pin', out);

    out = msg('r-bob2', {action: 'join', role: 'player', nick: 'imposter', pin, reconnectId: 'r-bob'});
    ok(sent(out, 'r-bob2')[0].nick === 'bob', 'rejoining player keeps its nick', out);
    const catchUp = sent(out, 'r-bob2')[1];
    ok(catchUp?.action === 'questBegin' && catchUp.number === 1 && catchUp.question.question === 'Q1' && catchUp.elapsed >= 0,
        'rejoining player gets the open question again', catchUp);
    out = msg('r-eve', {action: 'join', role: 'player', nick: 'bob', pin, reconnectId: 'r-alice'});
    ok(sent(out, 'r-eve')[0].errorType === 'wrongNick', "someone else's session cannot be reused", out);

    msg('r-host2', {action: 'questEnd', pin, correctAnswer: 'blue'});
    out = msg('r-alice3', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'r-alice2'});
    const missed = sent(out, 'r-alice3')[1];
    ok(missed?.action === 'questEnd' && missed.number === 1 && missed.correctAnswer === 'blue',
        'player back after the question closed gets its result', sent(out, 'r-alice3'));
    out = msg('r-dave', {action: 'join', role: 'player', nick: 'dave', pin});
    ok(sent(out, 'r-dave').length === 1, 'new player gets no old result', out);

    out = msg('r-host2', {action: 'questBegin', pin, question: {question: 'Q2'}});
    ok(grouped(out)[0].msg.number === 2, 'next question is number 2', out);
    out = msg('r-erin', {action: 'join', role: 'player', nick: 'erin', pin});
    ok(sent(out, 'r-erin')[1]?.number === 2, 'player joining mid-question gets it', out);
};

exports.testQuizEnd = () => {
    drain();
    const pin = hostGame('e-host');
    msg('e-alice', {action: 'join', role: 'player', nick: 'alice', pin});
    msg('e-bob', {action: 'join', role: 'player', nick: 'bob', pin});
    drain();

    let out = msg('e-host', {action: 'quizEnd', pin, scores: {alice: 1500, bob: 99999, mallory: 800, eve: 'x'}});
    const end = grouped(out)[0];
    ok(end?.msg.action === 'quizEnd', 'quizEnd goes to the group', out);
    ok(Object.keys(end.msg.scores).sort().join() === 'alice,bob', 'quizEnd keeps only joined players', end);
    const create = out.find((e) => e.content === 'create');
    ok(create, 'results are created', out);
    ok(create.params.parentPath === '/xphoot/results', 'results go to the site results folder', create);
    ok(create.params.contentType === 'com.enonic.app.xphoot:gameResult', 'results are a gameResult', create);
    ok(create.params.data.players[0].nick === 'bob' && create.params.data.players[0].score === 2000,
        'scores are capped at 1000 per question', create.params.data);
    ok(out.some((e) => e.content === 'publish' && e.params.keys[0] === 'result1'), 'results are published', out);
    ok(out.some((e) => e.context === 'run' && e.ctx.branch === 'draft' && e.ctx.principals[0] === 'role:system.admin'),
        'results are written as system in draft', out);

    out = msg('e-host', {action: 'quizEnd', pin, scores: {alice: 1}});
    ok(!out.some((e) => e.content === 'create'), 'a game is saved only once', out);
    ok(gamesMap().ttls[pin] === 600, 'ended game is kept briefly for reconnecting players', gamesMap().ttls[pin]);
    out = msg('e-alice2', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'e-alice'});
    const final = sent(out, 'e-alice2')[1];
    ok(final?.action === 'quizEnd' && final.scores.alice === 1500, 'player back after the end gets the final scores', sent(out, 'e-alice2'));
    ok(gamesMap().ttls[pin] === 600, 'rejoining does not extend an ended game', gamesMap().ttls[pin]);
    out = msg('e-host', {action: 'questBegin', pin, question: {question: 'Q3'}});
    ok(grouped(out).length === 0, 'ended game takes no more questions', out);
    out = msg('e-late', {action: 'join', role: 'player', nick: 'late', pin});
    ok(sent(out, 'e-late')[0].errorType === 'wrongPin', 'ended game cannot be joined', out);
};

exports.testHostPin = () => {
    drain();
    let out = msg('h1', {action: 'join', role: 'host', gameId: 'g1', hostKey: KEY});
    ok(sent(out, 'h1')[0].errorType === 'wrongHostPin' && !sent(out, 'h1')[0].game, 'a new game needs a host PIN', out);
    for (const hostPin of ['abc', 'with space', 'tøys', 'x'.repeat(33), 42424]) {
        out = msg('h1', {action: 'join', role: 'host', gameId: 'g1', hostKey: KEY, hostPin});
        ok(sent(out, 'h1')[0].errorType === 'wrongHostPin', `letters and digits, 4 to 32: ${hostPin}`, out);
    }
    out = msg('h1', {action: 'join', role: 'host', gameId: 'g1', hostKey: KEY, hostPin: ' S3cRET '});
    const ack = sent(out, 'h1')[0];
    ok(ack.pin && ack.game, 'a host PIN starts the game', out);
    ok(gamesMap().get(ack.pin).hostPin === 's3cret', 'kept in lower case', gamesMap().get(ack.pin));
    close('h1');
    out = msg('h2', {action: 'join', role: 'host', gameId: 'g1', pin: ack.pin, hostKey: KEY});
    ok(sent(out, 'h2')[0].pin === ack.pin, 'a reloaded host page takes its game back with its key alone', out);

    out = msg('hr', {action: 'join', role: 'remote', pin: ack.pin});
    ok(sent(out, 'hr')[0].errorType === 'wrongHostPin', 'a remote control needs the host PIN', out);
    out = msg('hr', {action: 'join', role: 'remote', pin: ack.pin, hostPin: 's3cret'});
    ok(sent(out, 'hr')[0].pin === ack.pin, 'and joins with it, in any case', out);
    out = msg('hp', {action: 'join', role: 'player', nick: 'zed', pin: ack.pin});
    ok(sent(out, 'hp')[0].nick === 'zed', 'players need no host PIN', out);

    for (let i = 0; i < 8; i++) { // with the one without a PIN: 9 wrong ones
        msg('hg', {action: 'join', role: 'remote', pin: ack.pin, hostPin: `guess${i}`});
    }
    out = msg('hr2', {action: 'join', role: 'remote', pin: ack.pin, hostPin: 'S3CRET'});
    ok(sent(out, 'hr2')[0].pin === ack.pin, 'the right PIN still works after 9 wrong ones', out);
    msg('hg', {action: 'join', role: 'remote', pin: ack.pin, hostPin: 'guess9'});
    out = msg('hr3', {action: 'join', role: 'remote', pin: ack.pin, hostPin: 's3cret'});
    ok(sent(out, 'hr3')[0].errorType === 'locked', 'after 10 wrong ones, no more remotes', out);
    out = msg('hr4', {action: 'join', role: 'remote', pin: '00000', hostPin: 's3cret'});
    ok(sent(out, 'hr4')[0].errorType === 'wrongPin', 'a game that is not there', out);
};

exports.testRemovePlayer = () => {
    drain();
    const pin = hostGame('r-host');
    msg('r-alice', {action: 'join', role: 'player', nick: 'alice', pin});
    msg('r-troll', {action: 'join', role: 'player', nick: 'troll', pin});

    let out = msg('r-alice', {action: 'removePlayer', pin, nick: 'troll'});
    ok(out.length === 0 && gamesMap().get(pin).nicks.includes('troll'), 'only the host can remove a player', out);

    out = msg('r-host', {action: 'removePlayer', pin, nick: 'troll'});
    ok(sent(out, 'r-troll')[0]?.action === 'removed', 'the removed player is told', out);
    ok(out.some((e) => e.ws === 'removeFromGroup' && e.id === 'r-troll'), 'and leaves the game group', out);
    ok(!gamesMap().get(pin).nicks.includes('troll'), 'the nick is no longer in the game', gamesMap().get(pin));

    out = msg('r-troll', {action: 'playerAnswer', pin, answer: 'red'});
    ok(sent(out, 'r-host').length === 0, 'a removed session cannot answer', out);
    out = msg('r-troll2', {action: 'join', role: 'player', nick: 'troll', pin, reconnectId: 'r-troll'});
    ok(sent(out, 'r-troll2')[0]?.errorType === 'removed', 'nor rejoin with its old session', out);
    out = msg('r-new', {action: 'join', role: 'player', nick: 'troll', pin});
    ok(sent(out, 'r-new')[0]?.nick === 'troll', 'the nick is free for someone else', out);

    msg('r-host', {action: 'questBegin', pin, number: 1, question: {question: 'Q', red: 'A', blue: 'B'}});
    out = msg('r-host', {action: 'removePlayer', pin, nick: 'alice'});
    ok(out.length === 0 && gamesMap().get(pin).nicks.includes('alice'), 'no removing once the game has started', out);
};

exports.testPauseAndResults = () => {
    drain();
    const pin = hostGame('z-host');
    msg('z-alice', {action: 'join', role: 'player', nick: 'alice', pin});
    msg('z-host', {action: 'questBegin', pin, number: 1, question: {question: 'Q', red: 'A', blue: 'B'}});
    questionStartedAgo(pin, 4000);

    let out = msg('z-alice', {action: 'pause', pin});
    ok(out.length === 0, 'only the host pauses', out);
    out = msg('z-host', {action: 'pause', pin});
    ok(grouped(out)[0]?.msg.action === 'pause' && grouped(out)[0].msg.number === 1, 'the pause goes to the phones', out);
    out = msg('z-host', {action: 'pause', pin});
    ok(out.length === 0, 'pausing twice sends nothing', out);

    out = msg('z-alice', {action: 'playerAnswer', pin, answer: 'red', timeUsed: 100});
    ok(sent(out, 'z-host').length === 0, 'no answers while paused', out);

    // a phone back while paused gets the question, the time gone before the pause, and the pause
    out = msg('z-alice2', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'z-alice'});
    const begin = sent(out, 'z-alice2').find((m) => m.action === 'questBegin');
    ok(begin && begin.elapsed >= 4000 && begin.elapsed < 4500, 'catch-up counts the time up to the pause', begin);
    ok(sent(out, 'z-alice2').some((m) => m.action === 'pause'), 'and says it is paused', out);

    // 30 s paused: the clock moves on from where it stopped
    gamesMap().modify({key: pin, ttlSeconds: 21600, func: (game) => ({
        ...game, current: {...game.current, pausedAt: game.current.pausedAt - 30000, startedAt: game.current.startedAt - 30000}
    })});
    out = msg('z-host', {action: 'resume', pin});
    ok(grouped(out)[0]?.msg.action === 'resume', 'the resume goes to the phones', out);
    out = msg('z-alice2', {action: 'playerAnswer', pin, answer: 'red', timeUsed: 999999});
    const answer = sent(out, 'z-host')[0];
    ok(answer && answer.timeUsed >= 4000 && answer.timeUsed < 4500, 'the paused time does not count', answer);

    out = msg('z-host', {action: 'questEnd', pin, correctAnswer: 'red', results: {
        alice: {points: 799.6, total: 799.6, place: 1}, ghost: {points: 5, total: 5, place: 1}, ['__proto__']: {points: 1}
    }});
    const end = grouped(out)[0]?.msg;
    ok(JSON.stringify(end?.results) === '{"alice":{"points":800,"total":800,"place":1}}',
        'results go to the phones, for joined players only, rounded', end);
    out = msg('z-host', {action: 'questEnd', pin, correctAnswer: 'red', results: {alice: {points: -1, total: 'x', place: 0}}});
    ok(JSON.stringify(grouped(out)[0]?.msg.results) === '{}', 'invalid results are dropped', out);

    out = msg('z-alice3', {action: 'join', role: 'player', nick: 'alice', pin, reconnectId: 'z-alice2'});
    ok(sent(out, 'z-alice3').find((m) => m.action === 'questEnd')?.results !== undefined, 'a phone back later gets the results', out);
};

exports.testUserInput = () => {
    drain();
    const nick = require('/lib/xphoot/nick.js');
    ok(nick.normalize('  al​ice‮  ') === 'alice', 'zero-width and bidi characters are dropped');
    ok(nick.normalize('a\tb\n c') === 'a b c', 'line breaks and tabs become single spaces');
    ok(nick.normalize('Z̵̶̷̸o') === 'Z̵̶o', 'at most two combining marks on a letter');
    ok(nick.normalize('\u{1F469}‍\u{1F680}') === '\u{1F469}‍\u{1F680}', 'joiner inside emoji kept');
    ok(nick.normalize('‍x‍') === 'x', 'joiner at the ends dropped');
    ok(nick.normalize('\u{1F600}'.repeat(30)) === '\u{1F600}'.repeat(20), 'at most 20 characters, emoji count once');
    ok(nick.normalize('é') === 'é', 'composed form');
    ok(nick.normalize(null) === '' && nick.normalize({}) === '[object Object]', 'anything becomes text');
    ok(nick.key('Ａｌｉｃｅ') === nick.key('alice'), 'fullwidth and case are the same nick');

    const pin = hostGame('u-host');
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

    const raw = (session, message) => {
        hub.webSocketEvent({type: 'message', session: {id: session}, data: WS_DATA, message});
        return drain();
    };
    ok(raw('u9', 'not json').length === 0 && raw('u9', 'null').length === 0 && raw('u9', '"join"').length === 0,
        'messages that are no objects are ignored');
    const huge = JSON.stringify({action: 'join', role: 'player', nick: 'big', pin, pad: 'x'.repeat(70000)});
    ok(raw('u9', huge).length === 0, 'oversized messages are ignored');

    msg('u-host', {action: 'questBegin', pin, number: 1, question: {question: 'Q', red: 'A', blue: 'B'}});
    out = msg('u-host', {action: 'quizEnd', pin, scores: JSON.parse('{"__proto__": 5, "constructor": 3, "alice": 1, "mallory": 9}')});
    const end = grouped(out).map((e) => e.msg).find((m) => m.action === 'quizEnd');
    ok(end && Object.keys(end.scores).join() === '__proto__,constructor,alice', 'odd nicks keep their scores; strangers do not', end);
};

exports.testRemoteControl = () => {
    drain();
    const pin = hostGame('rc-host');
    msg('rc-alice', {action: 'join', role: 'player', nick: 'alice', pin});

    let out = msg('rc-phone', {action: 'join', role: 'remote', pin, hostKey: KEY});
    ok(sent(out, 'rc-phone')[0].errorType === 'wrongHostPin' && !out.some((e) => e.ws === 'addToGroup'),
        'the host key does not let a remote in: the host PIN does', out);
    out = msg('rc-phone', {action: 'join', role: 'remote', pin: '00000', hostPin: HOST_PIN});
    ok(sent(out, 'rc-phone')[0].errorType === 'wrongPin', 'and a running game', out);
    out = msg('rc-phone', {action: 'join', role: 'remote', pin, hostPin: HOST_PIN});
    ok(sent(out, 'rc-phone')[0].pin === pin && sent(out, 'rc-phone')[0].name === 'Nerd quiz', 'a remote joins with the host PIN', out);
    ok(sent(out, 'rc-phone')[0].bigScreen === true, 'and learns the big screen is there, to tell where the game is', out);
    ok(out.some((e) => e.ws === 'addToGroup' && e.group === `${pin}/remote`), 'in the remote group, not the players', out);
    ok(sent(out, 'rc-host')[0]?.action === 'remoteJoined' && sent(out, 'rc-host')[0].remotes === 1, 'the host is told', out);

    out = msg('rc-phone', {action: 'remote', pin, command: 'pause'});
    ok(sent(out, 'rc-host')[0]?.command === 'pause', 'a command goes to the host', out);
    out = msg('rc-phone', {action: 'remote', pin, command: 'remove', nick: 'alice'});
    ok(sent(out, 'rc-host')[0]?.nick === 'alice', 'removing a player names it', out);
    out = msg('rc-phone', {action: 'remote', pin, command: 'quizEnd'});
    ok(out.length === 0, 'unknown commands are dropped', out);
    out = msg('rc-alice', {action: 'remote', pin, command: 'next'});
    ok(out.length === 0, 'players cannot send commands', out);
    out = msg('rc-phone', {action: 'questBegin', pin, question: {question: 'Q'}});
    ok(out.length === 0, 'a remote does not drive the game itself', out);

    out = msg('rc-host', {action: 'remoteState', pin, state: {phase: 'lobby', players: ['alice']}});
    ok(grouped(out)[0]?.group === `${pin}/remote` && grouped(out)[0].msg.state.phase === 'lobby', 'the host tells the remotes where the game is', out);
    out = msg('rc-alice', {action: 'remoteState', pin, state: {phase: 'over'}});
    ok(out.length === 0, 'only the host does', out);

    out = msg('rc-host', {action: 'quizEnd', pin, scores: {alice: 1}});
    ok(grouped(out).some((e) => e.group === `${pin}/remote` && e.msg.state.phase === 'over'), 'the remotes learn the game is over', out);

    const pin2 = hostGame('rc-host2');
    msg('rc-phone2', {action: 'join', role: 'remote', pin: pin2, hostPin: HOST_PIN});
    out = close('rc-phone2');
    ok(out.some((e) => e.ws === 'removeFromGroup' && e.group === `${pin2}/remote`), 'a remote leaves its group', out);
    ok(sent(out, 'rc-host2')[0]?.action === 'remoteLeft' && sent(out, 'rc-host2')[0].remotes === 0, 'the host shows its buttons again', out);

    // the big screen goes away
    msg('rc-phone3', {action: 'join', role: 'remote', pin: pin2, hostPin: HOST_PIN});
    out = close('rc-host2');
    ok(grouped(out).some((e) => e.group === `${pin2}/remote` && e.msg.state.phase === 'noScreen'), 'the remotes learn the big screen is gone', out);
    out = msg('rc-phone4', {action: 'join', role: 'remote', pin: pin2, hostPin: HOST_PIN});
    ok(sent(out, 'rc-phone4')[0].bigScreen === false, 'and so do the ones that join while it is', out);
    out = msg('rc-host2b', {action: 'join', role: 'host', gameId: 'g1', pin: pin2, hostKey: KEY});
    ok(sent(out, 'rc-host2b')[0].pin === pin2 && sent(out, 'rc-host2b')[0].remotes === 2, 'it comes back, and sends where the game is', out);
    out = close('rc-phone3');
    ok(!grouped(out).some((e) => e.msg.state?.phase === 'noScreen'), 'a remote leaving says nothing of the big screen', out);

};

exports.testStartFromRemote = () => {
    drain();
    const SCREEN = 'k3x9p2m7';
    let out = msg('sc-phone', {action: 'join', role: 'control', gameId: 'g1', hostKey: KEY, screen: SCREEN});
    ok(sent(out, 'sc-phone')[0].errorType === 'wrongHostPin', 'starting needs a host PIN', out);
    out = msg('sc-phone', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, screen: SCREEN});
    ok(sent(out, 'sc-phone')[0].error, 'and a host key, for the big screen', out);
    for (const screen of [undefined, 'short', 'K3X9P2M7', 'k3x9p2m7x']) {
        out = msg('sc-phone', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, hostKey: KEY, screen});
        ok(sent(out, 'sc-phone')[0].error, 'and a screen code of 8 lower case letters and digits', [screen, out]);
    }
    out = msg('sc-phone', {action: 'join', role: 'control', gameId: 'notagame', hostPin: HOST_PIN, hostKey: KEY, screen: SCREEN});
    ok(sent(out, 'sc-phone')[0].errorType === 'wrongGame', 'and a quiz', out);

    out = msg('sc-phone', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, hostKey: KEY, screen: SCREEN});
    const ack = sent(out, 'sc-phone')[0];
    ok(/^\d{5}$/.test(ack.pin) && ack.created === true && ack.name === 'Nerd quiz' && ack.gameId === 'g1', 'a remote control starts a game', ack);
    ok(!ack.game, 'without the questions: only the big screen gets those', ack);
    ok(out.some((e) => e.ws === 'addToGroup' && e.group === `${ack.pin}/remote`), 'and controls it', out);
    const {pin} = ack;
    ok(gamesMap().get(pin).host === null && gamesMap().get(pin).remotes === 1, 'no big screen yet', gamesMap().get(pin));

    const games = require('/lib/xphoot/games.js');
    ok(JSON.stringify(games.findScreen(SCREEN)) === JSON.stringify({pin, game: 'g1', key: KEY}),
        'the big screen link leads to the game', games.findScreen(SCREEN));
    ok(games.findScreen('zzzzzzzz') === null, 'other codes lead nowhere');
    const hostPage = (path) => JSON.parse(JSON.parse(require('/cms/controllers/host/host.js').get({path}).body).model.config);
    ok(JSON.stringify(hostPage('/site/host/K3X9P2M7').screen) === JSON.stringify({pin, game: 'g1', key: KEY}),
        'the host page at the link joins the game, whatever the case of the code', hostPage('/site/host/K3X9P2M7'));
    ok(hostPage('/site/host/zzzzzzzz').screen === null && !('screen' in hostPage('/site/host')),
        'a code that leads nowhere is told; the host page without one has none', hostPage('/site/host/zzzzzzzz'));
    out = msg('sc-other', {action: 'join', role: 'control', gameId: 'g1', hostPin: HOST_PIN, hostKey: KEY, screen: SCREEN});
    ok(sent(out, 'sc-other')[0].errorType === 'notConnected', 'a code in use is not given to another game', out);

    out = msg('sc-player', {action: 'join', role: 'player', nick: 'alice', pin});
    ok(sent(out, 'sc-player')[0].nick === 'alice', 'players can join before the big screen is there', out);

    out = msg('sc-thief', {action: 'join', role: 'host', gameId: 'g1', pin, hostPin: HOST_PIN});
    ok(sent(out, 'sc-thief')[0].pin !== pin, 'the host PIN does not make a big screen: the key does', out);
    out = msg('sc-screen', {action: 'join', role: 'host', gameId: 'g1', pin, hostKey: KEY});
    const screen = sent(out, 'sc-screen')[0];
    ok(screen.pin === pin && screen.game.questions.length === 2, 'the big screen joins with the key from the link', screen);
    ok(screen.remotes === 1 && JSON.stringify(screen.players) === '["alice"]' && screen.current === null,
        'and learns of the remote control and the players', screen);

    out = msg('sc-phone', {action: 'remote', pin, command: 'go'});
    ok(sent(out, 'sc-screen')[0]?.command === 'go', 'the remote control drives the big screen', out);
};

exports.testCluster = () => {
    drain();
    // the host and the players may be connected to different nodes
    let out = msg('cl-host', {action: 'join', role: 'host', gameId: 'g1', hostKey: KEY, hostPin: HOST_PIN});
    const {pin} = sent(out, 'cl-host')[0];
    ok(out.some((e) => e.ws) && !out.some((e) => e.event), 'the answer to the sender, and its group, stay on its node', out);
    out = msg('cl-player', {action: 'join', role: 'player', nick: 'remy', pin});
    const relayed = out.filter((e) => e.event === 'com.enonic.app.xphoot.websocket');
    ok(relayed.length === 1 && relayed[0].distributed === true && relayed[0].data.op === 'send' && relayed[0].data.target === 'cl-host'
        && JSON.parse(relayed[0].data.value).action === 'playerJoined', 'a message to the host goes to every node', out);
    ok(sent(out, 'cl-host')[0].action === 'playerJoined', 'and is sent here too, in case the host is on this node', out);
    // the host removes a player connected to another node
    msg('cl-player2', {action: 'join', role: 'player', nick: 'rita', pin});
    const removal = msg('cl-host', {action: 'removePlayer', pin, nick: 'rita'});
    ok(removal.some((e) => e.event && e.data.op === 'remove' && e.data.target === pin && e.data.value === 'cl-player2')
        && removal.some((e) => e.event && e.data.op === 'send' && e.data.target === 'cl-player2'),
        'the node of the player hears of it, and takes the player out of the game group', removal);

    out = msg('cl-host', {action: 'questBegin', pin, number: 1, question: {answer: 'red'}});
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
