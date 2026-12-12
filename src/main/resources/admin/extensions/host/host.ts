import type {Content, Request, Response} from '@enonic-types/core';
import {get as getContent, getSite} from '/lib/xp/content';
import {run} from '/lib/xp/context';
import {NO_CACHE} from '/lib/xphoot/http';
import {getSiteConfigForContent} from '/lib/xphoot/site';
import {language, phrases, type Phrases} from '/lib/xphoot/i18n';

/** What Content Studio sends with the selected content. */
interface PanelParams {
    contentId?: string;
    repository?: string;
    branch?: string;
}

const PROJECT_REPOSITORY = 'com.enonic.cms.';

/**
 * A Content Studio context panel for quizzes: the link that opens the host screen with the quiz
 * picked, to open on the big screen or pass on. Quizzes are hosted from the published site, so the
 * panel says when the quiz is not published yet.
 */
export const get = (req: Request): Response => {
    const {contentId, repository} = req.params as PanelParams;
    const t = (phrases(language(req), ['panel']) as {panel: Phrases}).panel as Record<string, string>;
    const html = (body: string) => ({
        contentType: 'text/html',
        headers: NO_CACHE,
        body: `<div class="xphoot-host-panel" style="padding: 0 1em; line-height: 1.5">${body}</div>`
    });
    if (!contentId || !repository?.startsWith(PROJECT_REPOSITORY)) {
        return html(`<p>${escape(t.notAQuiz)}</p>`);
    }

    const inBranch = <T>(branch: string, callback: () => T) => run({repository, branch}, callback);
    const quiz = inBranch('draft', () => getContent<Content>({key: contentId}));
    const site = inBranch('draft', () => getSite({key: contentId}));
    if (quiz?.type !== `${app.name}:game` || !site) {
        return html(`<p>${escape(t.notAQuiz)}</p>`);
    }
    const published = !!inBranch('master', () => getContent({key: contentId}));

    const url = `${siteUrl(contentId, repository, site._path)}/host?game=${encodeURIComponent(quiz._id)}`;
    return html([
        `<p>${escape(t.intro)}</p>`,
        `<p><a href="${escape(url)}" target="_blank" rel="noopener" style="font-weight: bold">${escape(t.open)}</a></p>`,
        `<p style="word-break: break-all; user-select: all"><code>${escape(url)}</code></p>`,
        published ? '' : `<p style="color: #b22222">${escape(t.notPublished)}</p>`
    ].join(''));
};

/**
 * The published site's address: the site's "Base public URL", or its address on this server, which
 * works where the admin is reached.
 */
const siteUrl = (contentId: string, repository: string, sitePath: string) => {
    const configured = getSiteConfigForContent(contentId, repository, 'master')?.playerUrl;
    if (configured) {
        return configured.replace(/\/+$/, '');
    }
    const project = repository.substring(PROJECT_REPOSITORY.length);
    return `/site/${encodeURIComponent(project)}/master${sitePath.split('/').map(encodeURIComponent).join('/')}`;
};

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
