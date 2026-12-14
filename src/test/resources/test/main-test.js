const t = require('/lib/xp/testing');

const calls = {
    projectGet: 0,
    projectCreate: 0,
    importNodes: 0,
    publish: 0,
    createdId: null
};

t.mock('/lib/xp/cluster.js', {
    isLeader: () => true
});

t.mock('/lib/xp/context.js', {
    run: (params, callback) => callback(),
    get: () => ({
        authInfo: {
            user: {
                key: 'user:system:su'
            }
        }
    })
});

t.mock('/lib/xp/project.js', {
    get: () => {
        calls.projectGet++;
        return null;
    },
    create: ({id, publicRead}) => {
        calls.projectCreate++;
        calls.createdId = id;
        calls.publicRead = publicRead;
        return {id};
    }
});

t.mock('/lib/xp/export.js', {
    importNodes: () => {
        calls.importNodes++;
        return {
            importErrors: []
        };
    }
});

t.mock('/lib/xp/content.js', {
    publish: () => {
        calls.publish++;
        return {
            failedContents: [],
            pushedContents: ['/xphoot']
        };
    }
});

const listeners = [];
t.mock('/lib/xp/event.js', {
    listener: (params) => listeners.push(params)
});

require('/main.js');

exports.testListensToOtherNodes = () => {
    t.assertEquals(1, listeners.length, 'one listener, for websocket messages from other cluster nodes');
    t.assertEquals('custom.com.enonic.app.xphoot.websocket', listeners[0].type, 'listener type');
    t.assertTrue(listeners[0].localOnly === false, 'events from the whole cluster');
};

exports.testInitImportsContentWhenProjectMissing = () => {
    t.assertEquals(1, calls.projectGet, 'getProject should be called once');
    t.assertEquals(1, calls.projectCreate, 'createProject should be called once');
    t.assertEquals('xphoot', calls.createdId, 'created project id');
    t.assertTrue(calls.publicRead === true, 'the project is public, so is the site');
    t.assertEquals(1, calls.importNodes, 'content should be imported synchronously');
    t.assertEquals(1, calls.publish, 'root content should be published synchronously');
};
