const assetLib = require('/lib/enonic/asset');

/**
 * Builds lib-asset URLs for a map of name -> path (relative to /assets),
 * e.g. assetUrls({css: 'css/main.css'}) -> {css: '/.../_/com.enonic.app.xphoot:asset/<fingerprint>/css/main.css'}
 */
exports.assetUrls = (paths) => Object.fromEntries(
    Object.entries(paths).map(([name, path]) => [name, assetLib.assetUrl({path})])
);

/** The logo: dressed for Christmas through December, by server time. */
exports.logo = (date = new Date()) => (date.getMonth() === 11 ? 'img/logo-christmas.svg' : 'img/logo.svg');
