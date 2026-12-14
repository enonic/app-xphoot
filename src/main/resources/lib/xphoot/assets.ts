import {assetUrl} from '/lib/enonic/asset';

/**
 * Builds lib-asset URLs for a map of name -> path (relative to /assets),
 * e.g. assetUrls({css: 'css/main.css'}) -> {css: '/.../_/com.enonic.app.xphoot:asset/<fingerprint>/css/main.css'}
 */
export const assetUrls = <Name extends string>(paths: Record<Name, string>): Record<Name, string> => Object.fromEntries(
    Object.entries<string>(paths).map(([name, path]) => [name, assetUrl({path})])
) as Record<Name, string>;

/** The logo, dressed for Christmas with the Christmas theme (see christmas in lib/xphoot/site). */
export const logo = (christmas: boolean) => (christmas ? 'img/logo-christmas.svg' : 'img/logo.svg');

/** What the remote control's Play sound plays on the big screens: sleigh bells with the Christmas theme, else cheers. */
export const sound = (christmas: boolean) => (christmas ? 'audio/bells.mp3' : 'audio/cheers.mp3');
