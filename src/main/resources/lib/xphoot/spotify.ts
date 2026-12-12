import {request as httpRequest} from '/lib/http-client';
import {newCache} from '/lib/cache';
import type {SiteConfig} from '/lib/xphoot/site';

/** A Spotify track, with the fields the app uses. */
export interface Track {
    id: string;
    name: string;
    preview_url?: string | null;
    artists?: {name: string}[];
    album?: {
        name: string;
        images?: {url: string}[];
    };
}

/** Spotify's paging object for tracks. */
export interface TrackPage {
    items: Track[];
    total: number;
}

// Spotify access tokens per client id. Tokens are valid for an hour.
const tokenCache = newCache({
    size: 10,
    expire: 50 * 60
});

/**
 * Spotify Web API access with the client credentials from the xpHoot site config
 * (spotifyClientId, spotifyClientSecret). All functions return null when Spotify is not
 * configured or a request fails.
 */

type ConfiguredSiteConfig = SiteConfig & {spotifyClientId: string; spotifyClientSecret: string};

const isConfigured = (siteConfig: SiteConfig | null | undefined): siteConfig is ConfiguredSiteConfig =>
    !!(siteConfig?.spotifyClientId && siteConfig.spotifyClientSecret);

/** A track by id (https://developer.spotify.com/documentation/web-api/reference/get-track). */
const getTrack = (siteConfig: SiteConfig | null, id: string) =>
    request(siteConfig, `https://api.spotify.com/v1/tracks/${encodeURIComponent(id)}`, {}) as Track | null;

/** Searches tracks; returns Spotify's paging object for tracks, or null. */
const searchTracks = (siteConfig: SiteConfig | null, text: string, start: number, count: number) => (
    request(siteConfig, 'https://api.spotify.com/v1/search', {
        q: text,
        type: 'track',
        limit: String(count),
        offset: String(start)
    }) as {tracks?: TrackPage} | null
)?.tracks ?? null;

/** Spotify's answer as JSON, or null. */
const request = (siteConfig: SiteConfig | null, url: string, params: Record<string, string>): unknown => {
    const token = getToken(siteConfig);
    if (!token) {
        return null;
    }
    try {
        const response = httpRequest({
            url,
            method: 'GET',
            connectionTimeout: 5000,
            readTimeout: 10000,
            params,
            headers: {
                Authorization: `Bearer ${token}`
            }
        });
        if (response.status === 200) {
            return JSON.parse(response.body!);
        }
        if (response.status === 401) {
            tokenCache.remove(siteConfig!.spotifyClientId!); // a token means it is configured
        }
        log.warning(`Spotify request failed with status ${response.status}: ${url}`);
    } catch (e) {
        log.error(`Spotify request failed: ${url}: ${(e as Error).message}`);
    }
    return null;
};

const getToken = (siteConfig: SiteConfig | null) => {
    if (!isConfigured(siteConfig)) {
        return null;
    }
    const {spotifyClientId: clientId, spotifyClientSecret: clientSecret} = siteConfig;
    const token = tokenCache.get<string>(clientId, () => requestToken(clientId, clientSecret) || '');
    if (!token) {
        tokenCache.remove(clientId); // don't cache failures
    }
    return token || null;
};

const requestToken = (clientId: string, clientSecret: string): string | null => {
    try {
        const response = httpRequest({
            url: 'https://accounts.spotify.com/api/token',
            method: 'POST',
            contentType: 'application/x-www-form-urlencoded',
            headers: {
                Accept: 'application/json'
            },
            connectionTimeout: 5000,
            readTimeout: 10000,
            auth: {
                user: clientId,
                password: clientSecret
            },
            body: 'grant_type=client_credentials'
        });
        if (response.status === 200) {
            return (JSON.parse(response.body!) as {access_token: string}).access_token;
        }
        log.warning(`Could not obtain a Spotify token, status ${response.status}`);
    } catch (e) {
        log.error(`Could not obtain a Spotify token: ${(e as Error).message}`);
    }
    return null;
};

export {isConfigured, getTrack, searchTracks};
