import {apiUrl as portalApiUrl, getSite, pageUrl, portalScope, type ApiUrlParams} from '/lib/xp/portal';

/**
 * Absolute URL of the site's front page, without a trailing slash: the pages the site maps (/player,
 * /host, /screen) are below it. It is the site's Base URL (the site's form in Content Studio) when one
 * is set, so the QR codes and links point at the public address whatever address a page was opened
 * on. Else it is the address of the request, which follows virtual hosts.
 */
const getSiteUrl = () => {
    const site = getSite()!;
    const url = portalScope({key: site._id}).baseUrl || pageUrl({id: site._id, type: 'absolute'});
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
const getRemoteUrl = (pin?: string) => `${getSiteUrl()}/host${pin ? `#pin=${encodeURIComponent(pin)}` : ''}`;

/**
 * URL of one of this app's APIs, mounted on the site (see apis in cms/site.yaml).
 */
const apiUrl = (api: string, {type, params}: Pick<ApiUrlParams, 'type' | 'params'> = {}) => portalApiUrl({
    api: `${app.name}:${api}`,
    type,
    params
});

export {getSiteUrl, getPlayerUrl, getRemoteUrl, apiUrl};
