var portalLib = require('/lib/xp/portal');
var contentLib = require('/lib/xp/content');
var contextLib = require('/lib/xp/context');

/**
 * The xpHoot site of the current request. Falls back to looking the site up in the
 * current repository, for requests where the portal has no site context.
 */
function getSite() {
    return portalLib.getSite() || findSite();
}

function getSiteConfig() {
    var config = portalLib.getSiteConfig();
    if (config) {
        return config;
    }
    var site = findSite();
    return site ? contentLib.getSiteConfig({key: site._id, applicationKey: app.name}) : null;
}

/**
 * Site config of the site a given content belongs to, e.g. for Content Studio extensions,
 * which get the edited content's id and repository but run outside any site.
 */
function getSiteConfigForContent(contentId, repository, branch) {
    if (!contentId || !repository) {
        return null;
    }
    return contextLib.run({
        repository: repository,
        branch: branch || 'draft'
    }, function () {
        return contentLib.getSiteConfig({key: contentId, applicationKey: app.name});
    });
}

function findSite() {
    var result = contentLib.query({
        start: 0,
        count: 1,
        contentTypes: ['portal:site'],
        query: "data.siteConfig.applicationKey = '" + app.name + "'"
    });
    return result.hits.length ? result.hits[0] : null;
}

exports.getSite = getSite;
exports.getSiteConfig = getSiteConfig;
exports.getSiteConfigForContent = getSiteConfigForContent;
