// Creates the xpHoot project with the sample site and quizzes the first time the app starts.

var contextLib = require('/lib/xp/context');
var contentLib = require('/lib/xp/content');
var clusterLib = require('/lib/xp/cluster');
var exportLib = require('/lib/xp/export');
var projectLib = require('/lib/xp/project');

var PROJECT = {
    id: 'xphoot',
    displayName: 'xpHoot',
    description: 'The xpHoot site',
    readAccess: {
        public: true
    }
};

function initialize() {
    contextLib.run({
        user: {
            login: 'su',
            idProvider: 'system'
        },
        repository: 'com.enonic.cms.' + PROJECT.id,
        branch: 'draft'
    }, function () {
        if (projectLib.get({id: PROJECT.id})) {
            return;
        }
        if (!projectLib.create(PROJECT)) {
            log.error('Project "' + PROJECT.id + '" creation failed');
            return;
        }
        log.info('Project "' + PROJECT.id + '" created');
        importContent();
        publishContent();
    });
}

function importContent() {
    var result = exportLib.importNodes({
        source: resolve('/import'),
        targetNodePath: '/content',
        xslt: resolve('/import/replace_app.xsl'),
        xsltParams: {
            applicationId: app.name,
            projectName: PROJECT.id
        },
        versionAttributes: {
            'content.import': {
                user: contextLib.get().authInfo.user.key,
                optime: new Date().toISOString()
            },
            'vacuum.skip': {}
        },
        includeNodeIds: true
    });
    result.importErrors.forEach(function (error) {
        log.warning('Import error: ' + error.message);
    });
}

function publishContent() {
    var result = contentLib.publish({
        keys: ['/xphoot'],
        includeDependencies: true
    });
    if (!result || (result.failedContents && result.failedContents.length > 0)) {
        log.warning('Could not publish imported content: ' + JSON.stringify(result && result.failedContents));
    } else {
        log.info('Published ' + result.pushedContents.length + ' content items');
    }
}

if (clusterLib.isLeader()) {
    try {
        initialize();
    } catch (e) {
        log.error('Could not initialize the xpHoot project: ' + e.message);
    }
}
