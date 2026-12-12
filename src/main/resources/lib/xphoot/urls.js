var portalLib = require('/lib/xp/portal');

/**
 * Absolute URL of the site's public front page. Uses the "Base public URL" from the
 * site config when set, so links work behind proxies and on other hostnames.
 */
function getSiteUrl() {
    var siteConfig = portalLib.getSiteConfig() || {};
    var url = siteConfig.playerUrl || portalLib.pageUrl({path: portalLib.getSite()._path, type: 'absolute'});
    return url.replace(/\/+$/, '');
}

/**
 * Absolute URL of the player page, optionally with a game pin so only the nick is left to enter.
 */
function getPlayerUrl(pin) {
    return getSiteUrl() + '/player' + (pin ? '?pin=' + encodeURIComponent(pin) : '');
}

exports.getSiteUrl = getSiteUrl;
exports.getPlayerUrl = getPlayerUrl;
