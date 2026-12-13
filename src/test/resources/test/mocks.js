/*
 * Fakes for the XP and library APIs the app uses, so its scripts run in tests without a server.
 * Every call that changes something is recorded; tests read the records with drain().
 */
const t = require('/lib/xp/testing');

const calls = [];
const record = (entry) => calls.push(JSON.parse(JSON.stringify(entry)));

/** Returns and forgets the recorded calls. */
const drain = () => calls.splice(0, calls.length);

const fixtures = {
    site: {_id: 's1', _path: '/xphoot', type: 'portal:site', displayName: 'xpHoot'},
    siteConfig: {},
    content: {
        i1: {_id: 'i1', type: 'media:image'},
        a1: {_id: 'a1', type: 'media:audio'},
        img1: {_id: 'img1', type: 'media:image', x: {media: {imageInfo: {imageHeight: 900, imageWidth: 1600}}}},
        svg1: {_id: 'svg1', type: 'media:vector'},
        g1: {
            _id: 'g1', _path: '/xphoot/sample-quizzes/nerd-quiz', type: 'com.enonic.app.xphoot:game', displayName: 'Nerd quiz',
            data: {
                soundtrack: 'snd1',
                questions: [
                    {question: 'Q1', red: 'A', blue: 'B', answer: 'red'},
                    {question: 'Q2', red: 'A', blue: 'B', green: 'C', answer: 'green'}
                ]
            }
        },
        g2: {
            _id: 'g2', _path: '/xphoot/sample-quizzes/one', type: 'com.enonic.app.xphoot:game', displayName: 'One question',
            data: {questions: {question: 'Only', red: 'A', blue: 'B', answer: 'blue'}}
        },
        notagame: {_id: 'notagame', type: 'base:folder', displayName: 'Folder', data: {}}
    }
};

/** What the fakes return; tests may change it. */
const state = {
    portalSite: fixtures.site,
    portalSiteConfig: null,
    portalContent: null,
    // the site's Base URL (the site's form in Content Studio); null when none is set
    siteBaseUrl: 'https://quiz.example.com/site',
    projectExists: false,
    http: () => ({status: 500, body: ''})
};

// lib-grid: values are stored as JSON, so nothing is shared by reference, as in a real grid
const maps = {};
const getMap = (id) => {
    if (!maps[id]) {
        const values = {};
        const ttls = {};
        const read = (key) => (key in values ? JSON.parse(values[key]) : null);
        const write = (key, value, ttlSeconds) => {
            values[key] = JSON.stringify(value);
            ttls[key] = ttlSeconds;
        };
        maps[id] = {
            ttls,
            get: (key) => read(key),
            set: ({key, value, ttlSeconds}) => {
                if (value === null || value === undefined) {
                    delete values[key];
                    delete ttls[key];
                } else {
                    write(key, value, ttlSeconds);
                }
            },
            delete: (key) => {
                delete values[key];
                delete ttls[key];
            },
            modify: ({key, func, ttlSeconds}) => {
                const value = func(read(key));
                if (value === null || value === undefined) {
                    delete values[key];
                    delete ttls[key];
                    return null;
                }
                write(key, value, ttlSeconds);
                return read(key);
            }
        };
    }
    return maps[id];
};

t.mock('/lib/xp/grid.js', {getMap});

t.mock('/lib/xp/websocket.js', {
    send: (to, message) => record({ws: 'send', to, msg: JSON.parse(message)}),
    sendToGroup: (group, message) => record({ws: 'group', group, msg: JSON.parse(message)}),
    addToGroup: (group, id) => record({ws: 'addToGroup', group, id}),
    removeFromGroup: (group, id) => record({ws: 'removeFromGroup', group, id})
});

// events for the other nodes of a cluster are recorded; listeners are kept, for tests to call
const eventListeners = [];
t.mock('/lib/xp/event.js', {
    send: ({type, distributed, data}) => record({event: type, distributed, data}),
    listener: (params) => eventListeners.push(params)
});

t.mock('/lib/xp/content.js', {
    get: ({key}) => fixtures.content[key] || null,
    getSite: ({key}) => (fixtures.content[key] ? fixtures.site : null),
    getSiteConfig: ({key, applicationKey}) => {
        record({content: 'getSiteConfig', key, applicationKey});
        return fixtures.siteConfig;
    },
    query: ({contentTypes = []}) => (contentTypes.includes('portal:site')
                                     ? {total: 1, hits: [fixtures.site]}
                                     : {total: 2, hits: [fixtures.content.g1, fixtures.content.g2]}),
    create: (params) => {
        record({content: 'create', params});
        return {_id: 'result1', _path: `${params.parentPath}/result1`};
    },
    publish: (params) => {
        record({content: 'publish', params});
        return {pushedContents: params.keys, failedContents: []};
    }
});

t.mock('/lib/xp/context.js', {
    run: (ctx, callback) => {
        record({context: 'run', ctx});
        return callback();
    },
    get: () => ({repository: 'com.enonic.cms.xphoot', branch: 'master', authInfo: {user: {key: 'user:system:su'}}})
});

t.mock('/lib/xp/portal.js', {
    ...require('/test/csp-mock.js').portal,
    getSite: () => state.portalSite,
    getSiteConfig: () => state.portalSiteConfig,
    getContent: () => state.portalContent,
    apiUrl: ({api, type, path, params}) => {
        let url = `${type === 'websocket' ? 'ws://quiz.example.com' : ''}/site/xphoot/_/${api}`;
        if (path) {
            url += `/${[].concat(path).join('/')}`;
        }
        if (params) {
            url += `?${Object.entries(params).map(([k, v]) => `${k}=${v}`).join('&')}`;
        }
        return url;
    },
    baseUrl: () => 'https://quiz.example.com/site/xphoot/',
    // a page by id: the site's address on the request (a virtual host would change it)
    pageUrl: ({id, path, type}) => (id ? `${type === 'absolute' ? 'http://xp.local:8080' : ''}/site/xphoot/master/xphoot/` : path),
    portalScope: (params) => {
        record({portal: 'portalScope', params});
        return {baseUrl: state.siteBaseUrl};
    },
    attachmentUrl: ({id}) => `/att/${id}`,
    imageUrl: ({id, scale}) => `/img/${id}/${scale}`
});

t.mock('/lib/xp/cluster.js', {isLeader: () => true});

t.mock('/lib/xp/project.js', {
    get: () => (state.projectExists ? {id: 'xphoot'} : null),
    create: (params) => {
        record({project: 'create', params});
        return {id: params.id};
    }
});

t.mock('/lib/xp/export.js', {
    importNodes: ({source}) => {
        record({export: 'importNodes', source});
        return {importErrors: []};
    }
});

require('/test/i18n-mock.js');

t.mock('/lib/thymeleaf.js', {
    render: (view, model) => JSON.stringify({view: String(view), model})
});

t.mock('/lib/enonic/asset/index.js', {
    assetUrl: ({path}) => `/_/asset/fp/${path}`
});

t.mock('/lib/qrcode.js', {
    generateQrCode: ({text, size}) => `QR[${text}@${size}]`
});

t.mock('/lib/http-client.js', {
    request: (params) => {
        record({http: params.method, url: params.url, params: params.params || null});
        return state.http(params);
    }
});

/** Assertion with the failing value in the message. */
const ok = (condition, name, detail) => t.assertTrue(!!condition, detail === undefined ? name : `${name} -> ${JSON.stringify(detail)}`);

exports.record = record;
exports.drain = drain;
exports.fixtures = fixtures;
exports.state = state;
exports.getMap = getMap;
exports.eventListeners = eventListeners;
exports.ok = ok;
