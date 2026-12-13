import {getSite as getPortalSite, getSiteConfig as getPortalSiteConfig} from '/lib/xp/portal';
import {getSiteConfig as getContentSiteConfig, query} from '/lib/xp/content';
import {run} from '/lib/xp/context';

/** The xpHoot site config (form in cms/cms.yaml). Every field may be missing. */
export interface SiteConfig {
    playerUrl?: string;
    musicCountry?: string;
    /** standard, or christmas */
    theme?: string;
    /** Needed to start a new game, when set */
    startPin?: string;
}

/**
 * The xpHoot site of the current request. Falls back to looking the site up in the
 * current repository, for requests where the portal has no site context.
 */
const getSite = () => getPortalSite() || findSite();

const getSiteConfig = (): SiteConfig | null => {
    const config = getPortalSiteConfig<SiteConfig>();
    if (config) {
        return config;
    }
    const site = findSite();
    return site ? getContentSiteConfig<SiteConfig>({key: site._id, applicationKey: app.name}) : null;
};

/**
 * Site config of the site a given content belongs to, e.g. for Content Studio extensions,
 * which get the edited content's id and repository but run outside any site.
 */
const getSiteConfigForContent = (contentId: string | undefined, repository: string | undefined, branch: string | undefined) => {
    if (!contentId || !repository) {
        return null;
    }
    return run({repository, branch: branch || 'draft'},
        () => getContentSiteConfig<SiteConfig>({key: contentId, applicationKey: app.name}));
};

const findSite = () => {
    const result = query({
        start: 0,
        count: 1,
        contentTypes: ['portal:site'],
        query: `data.siteConfig.applicationKey = '${app.name}'`
    });
    return result.hits[0] || null;
};

/** Whether the site has the Christmas theme (site config): the Christmas logo, snow and sleigh bells. */
const christmas = () => getSiteConfig()?.theme === 'christmas';

export {getSite, getSiteConfig, getSiteConfigForContent, christmas};
