import {assetUrl} from '/lib/enonic/asset';

/**
 * Builds lib-asset URLs for a map of name -> path (relative to /assets),
 * e.g. assetUrls({css: 'css/main.css'}) -> {css: '/.../_/com.enonic.app.xphoot:asset/<fingerprint>/css/main.css'}
 */
export const assetUrls = <Name extends string>(paths: Record<Name, string>): Record<Name, string> => Object.fromEntries(
    Object.entries<string>(paths).map(([name, path]) => [name, assetUrl({path})])
) as Record<Name, string>;

/** Christmas: through December, by server time. */
export const christmas = (date = new Date()) => date.getMonth() === 11;

/** The sound the remote control plays on the big screens: sleigh bells through December, else cheers. */
export const seasonSound = (date = new Date()) => (christmas(date) ? 'bells' : 'cheers');

/** The logo: dressed for Christmas through December. */
export const logo = (date = new Date()) => (christmas(date) ? 'img/logo-christmas.svg' : 'img/logo.svg');
