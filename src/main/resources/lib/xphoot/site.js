const portalLib = require('/lib/xp/portal');
const contentLib = require('/lib/xp/content');
const contextLib = require('/lib/xp/context');

/**
 * The xpHoot site of the current request. Falls back to looking the site up in the
 * current repository, for requests where the portal has no site context.
 */
const getSite = () => portalLib.getSite() || findSite();

const getSiteConfig = () => {
    const config = portalLib.getSiteConfig();
    if (config) {
        return config;
    }
    const site = findSite();
    return site ? contentLib.getSiteConfig({key: site._id, applicationKey: app.name}) : null;
};

/**
 * Site config of the site a given content belongs to, e.g. for Content Studio extensions,
 * which get the edited content's id and repository but run outside any site.
 */
const getSiteConfigForContent = (contentId, repository, branch) => {
    if (!contentId || !repository) {
        return null;
    }
    return contextLib.run({repository, branch: branch || 'draft'},
        () => contentLib.getSiteConfig({key: contentId, applicationKey: app.name}));
};

const findSite = () => {
    const result = contentLib.query({
        start: 0,
        count: 1,
        contentTypes: ['portal:site'],
        query: `data.siteConfig.applicationKey = '${app.name}'`
    });
    return result.hits[0] || null;
};

exports.getSite = getSite;
exports.getSiteConfig = getSiteConfig;
exports.getSiteConfigForContent = getSiteConfigForContent;
