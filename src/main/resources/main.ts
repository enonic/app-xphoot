// Relays websocket messages between cluster nodes, and creates the xpHoot project with the sample site and quizzes the first time the app starts.

import {get as getContext, run} from '/lib/xp/context';
import {publish} from '/lib/xp/content';
import {isLeader} from '/lib/xp/cluster';
import {importNodes} from '/lib/xp/export';
import {create as createProject, get as getProject, type CreateProjectParams} from '/lib/xp/project';
import {listen} from '/lib/xphoot/relay';

const PROJECT: CreateProjectParams<Record<string, unknown>> = {
    id: 'xphoot',
    displayName: 'xpHoot',
    description: 'The xpHoot site',
    // everyone may read it, so the site is public
    publicRead: true
};

const initialize = () => run({
    user: {
        login: 'su',
        idProvider: 'system'
    },
    repository: `com.enonic.cms.${PROJECT.id}`,
    branch: 'draft'
}, () => {
    if (getProject({id: PROJECT.id})) {
        return;
    }
    if (!createProject(PROJECT)) {
        log.error(`Project "${PROJECT.id}" creation failed`);
        return;
    }
    log.info(`Project "${PROJECT.id}" created`);
    importContent();
    publishContent();
});

const importContent = () => {
    const {importErrors} = importNodes({
        source: resolve('/import'),
        targetNodePath: '/content',
        xslt: resolve('/import/replace_app.xsl'),
        xsltParams: {
            applicationId: app.name,
            projectName: PROJECT.id
        },
        versionAttributes: {
            'content.import': {
                // runs as su, so there is a user
                user: getContext().authInfo!.user!.key,
                optime: new Date().toISOString()
            },
            'vacuum.skip': {}
        },
        includeNodeIds: true
    });
    importErrors.forEach(({message}) => log.warning(`Import error: ${message}`));
};

const publishContent = () => {
    const result = publish({
        keys: ['/xphoot'],
        includeDependencies: true
    });
    if (!result || result.failedContents?.length > 0) {
        log.warning(`Could not publish imported content: ${JSON.stringify(result?.failedContents)}`);
    } else {
        log.info(`Published ${result.pushedContents.length} content items`);
    }
};

// on every node: websocket messages for the sockets connected to this one
listen();

if (isLeader()) {
    try {
        initialize();
    } catch (e) {
        log.error(`Could not initialize the xpHoot project: ${(e as Error).message}`);
    }
}
