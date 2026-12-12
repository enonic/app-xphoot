var portalLib = require('/lib/xp/portal');
var site = require('/lib/xphoot/site');

/**
 * Absolute URL of the site's public front page. Uses the "Base public URL" from the
 * site config when set, so links work behind proxies and on other hostnames.
 */
function getSiteUrl() {
    var siteConfig = site.getSiteConfig() || {};
    var url = siteConfig.playerUrl || portalLib.baseUrl({type: 'absolute'});
    return url.replace(/\/+$/, '');
}

/**
 * Absolute URL of the player page, optionally with a game pin so only the nick is left to enter.
 */
function getPlayerUrl(pin) {
    return getSiteUrl() + '/player' + (pin ? '?pin=' + encodeURIComponent(pin) : '');
}

/**
 * URL of one of this app's APIs, mounted on the site (see apis in cms/site.yaml).
 */
function apiUrl(api, params) {
    var opts = params || {};
    return portalLib.apiUrl({
        api: app.name + ':' + api,
        type: opts.type,
        params: opts.params
    });
}

exports.getSiteUrl = getSiteUrl;
exports.getPlayerUrl = getPlayerUrl;
exports.apiUrl = apiUrl;
