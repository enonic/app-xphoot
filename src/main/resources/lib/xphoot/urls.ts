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
 * Absolute URL of the remote control of a game. The pin and the host key are in the fragment, which
 * browsers do not send to the server.
 */
const getRemoteUrl = (pin: string, hostKey: string) =>
    `${getSiteUrl()}/remote#pin=${encodeURIComponent(pin)}&key=${encodeURIComponent(hostKey)}`;

/**
 * URL of one of this app's APIs, mounted on the site (see apis in cms/site.yaml).
 */
const apiUrl = (api: string, {type, params}: Pick<ApiUrlParams, 'type' | 'params'> = {}) => portalApiUrl({
    api: `${app.name}:${api}`,
    type,
    params
});

export {getSiteUrl, getPlayerUrl, getRemoteUrl, apiUrl};
