const {drain, getMap, ok} = require('/test/mocks.js');
const hub = require('/apis/game-hub/game-hub.js');

const WS_DATA = {repository: 'com.enonic.cms.xphoot', branch: 'master', hostPin: ''};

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

/** Starts a game of g1 with a host and returns its pin. */
const hostGame = (host) => sent(msg(host, {action: 'join', role: 'host', gameId: 'g1'}), host)[0].pin;

/** Pretends the open question started some time ago. */
const questionStartedAgo = (pin, ms) => gamesMap().modify({
    key: pin, ttlSeconds: 21600, func: (game) => ({...game, current: {...game.current, startedAt: Date.now() - ms}})
});

exports.testHandshake = () => {
    const handshake = hub.get({webSocket: {}});
    ok(handshake.webSocket.data.repository === 'com.enonic.cms.xphoot' && handshake.webSocket.data.branch === 'master',
        'handshake keeps repository and branch', handshake);
    ok(handshake.webSocket.data.hostPin === '', 'no host PIN configured: anyone may host', handshake);
    ok(hub.get({}).status === 404, 'no websocket: 404');
    drain();
};

exports.testHostingAndJoining = () => {
    drain();
    let out = msg('m1', {action: 'join', role: 'host', gameId: 'g1'});
    const ack = sent(out, 'm1')[0];
    ok(ack && typeof ack.pin === 'string' && /^\d{5}$/.test(ack.pin), 'host gets joinAck with a 5 digit string pin', ack);
    ok(ack.game.questions.length === 2 && ack.game.name === 'Nerd quiz', 'host gets the game with its questions', ack);
    const {pin} = ack;

    out = msg('m2', {action: 'join', role: 'host', gameId: 'notagame'});
    ok(sent(out, 'm2')[0].error === 'Game not found', 'unknown game is rejected', out);
    out = msg('m3', {action: 'join', role: 'host', gameId: 'g2'});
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
    out = msg('r-host2', {action: 'join', role: 'host', gameId: 'g1', pin});
    ok(sent(out, 'r-host2')[0].pin === pin, 'host reconnects to the same pin', out);
    ok(gamesMap().ttls[pin] === 21600, 'game is in the shared map with a TTL', gamesMap().ttls[pin]);
    ok(getMap('com.enonic.app.xphoot.sessions').ttls['r-bob'] === 21600, 'sessions expire too');

    out = msg('r-other', {action: 'join', role: 'host', gameId: 'g2', pin});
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
    const data = {...WS_DATA, hostPin: 's3cret'};
    let out = msg('h1', {action: 'join', role: 'host', gameId: 'g1'}, data);
    ok(sent(out, 'h1')[0].errorType === 'wrongHostPin' && !sent(out, 'h1')[0].game, 'hosting without the PIN is refused', out);
    out = msg('h1', {action: 'join', role: 'host', gameId: 'g1', hostPin: 'guess'}, data);
    ok(sent(out, 'h1')[0].error === 'Wrong host PIN.', 'a wrong PIN is refused', out);
    out = msg('h1', {action: 'join', role: 'host', gameId: 'g1', hostPin: ' s3cret '}, data);
    const ack = sent(out, 'h1')[0];
    ok(ack.pin && ack.game, 'the right PIN hosts the game', out);
    close('h1');
    out = msg('h2', {action: 'join', role: 'host', gameId: 'g1', pin: ack.pin}, data);
    ok(sent(out, 'h2')[0].errorType === 'wrongHostPin', 'taking over a running game needs the PIN too', out);
    out = msg('h2', {action: 'join', role: 'host', gameId: 'g1', pin: ack.pin, hostPin: 's3cret'}, data);
    ok(sent(out, 'h2')[0].pin === ack.pin, 'the host rejoins its game with the PIN', out);
    out = msg('hp', {action: 'join', role: 'player', nick: 'zed', pin: ack.pin}, data);
    ok(sent(out, 'hp')[0].nick === 'zed', 'players need no host PIN', out);
    for (let i = 0; i < 50; i++) {
        msg('h3', {action: 'join', role: 'host', gameId: 'g1', hostPin: `guess${i}`}, data);
    }
    out = msg('h3', {action: 'join', role: 'host', gameId: 'g1', hostPin: 's3cret'}, data);
    ok(sent(out, 'h3')[0].game, 'no lockout: the right PIN works after many wrong ones', out);
};
