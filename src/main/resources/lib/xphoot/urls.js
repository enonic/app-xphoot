const portalLib = require('/lib/xp/portal');
const site = require('/lib/xphoot/site');

/**
 * Absolute URL of the site's public front page. Uses the "Base public URL" from the
 * site config when set, so links work behind proxies and on other hostnames.
 */
const getSiteUrl = () => {
    const url = site.getSiteConfig()?.playerUrl || portalLib.baseUrl({type: 'absolute'});
    return url.replace(/\/+$/, '');
};

/**
 * Absolute URL of the player page, optionally with a game pin so only the nick is left to enter.
 */
const getPlayerUrl = (pin) => `${getSiteUrl()}/player${pin ? `?pin=${encodeURIComponent(pin)}` : ''}`;

/**
 * URL of one of this app's APIs, mounted on the site (see apis in cms/site.yaml).
 */
const apiUrl = (api, {type, params} = {}) => portalLib.apiUrl({
    api: `${app.name}:${api}`,
    type,
    params
});

exports.getSiteUrl = getSiteUrl;
exports.getPlayerUrl = getPlayerUrl;
exports.apiUrl = apiUrl;
