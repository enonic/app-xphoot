const assetLib = require('/lib/enonic/asset');

/**
 * Builds lib-asset URLs for a map of name -> path (relative to /assets),
 * e.g. assetUrls({css: 'css/main.css'}) -> {css: '/.../_/com.enonic.app.xphoot:asset/<fingerprint>/css/main.css'}
 */
exports.assetUrls = (paths) => Object.fromEntries(
    Object.entries(paths).map(([name, path]) => [name, assetLib.assetUrl({path})])
);

/** The logo: with a Santa hat from 1 December to 6 January. */
exports.logo = (date = new Date()) => {
    const month = date.getMonth();
    const christmas = month === 11 || (month === 0 && date.getDate() <= 6);
    return christmas ? 'img/logo-christmas.svg' : 'img/logo.svg';
};
