// Creates the xpHoot project with the sample site and quizzes the first time the app starts.

const contextLib = require('/lib/xp/context');
const contentLib = require('/lib/xp/content');
const clusterLib = require('/lib/xp/cluster');
const exportLib = require('/lib/xp/export');
const projectLib = require('/lib/xp/project');

const PROJECT = {
    id: 'xphoot',
    displayName: 'xpHoot',
    description: 'The xpHoot site',
    readAccess: {
        public: true
    }
};

const initialize = () => contextLib.run({
    user: {
        login: 'su',
        idProvider: 'system'
    },
    repository: `com.enonic.cms.${PROJECT.id}`,
    branch: 'draft'
}, () => {
    if (projectLib.get({id: PROJECT.id})) {
        return;
    }
    if (!projectLib.create(PROJECT)) {
        log.error(`Project "${PROJECT.id}" creation failed`);
        return;
    }
    log.info(`Project "${PROJECT.id}" created`);
    importContent();
    publishContent();
});

const importContent = () => {
    const {importErrors} = exportLib.importNodes({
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
    importErrors.forEach(({message}) => log.warning(`Import error: ${message}`));
};

const publishContent = () => {
    const result = contentLib.publish({
        keys: ['/xphoot'],
        includeDependencies: true
    });
    if (!result || result.failedContents?.length > 0) {
        log.warning(`Could not publish imported content: ${JSON.stringify(result?.failedContents)}`);
    } else {
        log.info(`Published ${result.pushedContents.length} content items`);
    }
};

if (clusterLib.isLeader()) {
    try {
        initialize();
    } catch (e) {
        log.error(`Could not initialize the xpHoot project: ${e.message}`);
    }
}
