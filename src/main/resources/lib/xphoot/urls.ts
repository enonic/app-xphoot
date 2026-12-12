import {apiUrl as portalApiUrl, baseUrl, type ApiUrlParams} from '/lib/xp/portal';
import {getSiteConfig} from '/lib/xphoot/site';

/**
 * Absolute URL of the site's public front page. Uses the "Base public URL" from the
 * site config when set, so links work behind proxies and on other hostnames.
 */
const getSiteUrl = () => {
    const url = getSiteConfig()?.playerUrl || baseUrl({type: 'absolute'});
    return url.replace(/\/+$/, '');
};

/**
 * Absolute URL of the player page, optionally with a game pin so only the nick is left to enter.
 */
const getPlayerUrl = (pin?: string) => `${getSiteUrl()}/player${pin ? `?pin=${encodeURIComponent(pin)}` : ''}`;

/**
 * Absolute URL of the remote control, optionally for a game: its pin goes in the fragment, which the
 * page reads. The remote control asks for the game's host PIN.
 */
const getRemoteUrl = (pin?: string) => `${getSiteUrl()}/remote${pin ? `#pin=${encodeURIComponent(pin)}` : ''}`;

/**
 * URL of one of this app's APIs, mounted on the site (see apis in cms/site.yaml).
 */
const apiUrl = (api: string, {type, params}: Pick<ApiUrlParams, 'type' | 'params'> = {}) => portalApiUrl({
    api: `${app.name}:${api}`,
    type,
    params
});

export {getSiteUrl, getPlayerUrl, getRemoteUrl, apiUrl};
