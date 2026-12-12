const httpClient = require('/lib/http-client');
const cacheLib = require('/lib/cache');

// Spotify access tokens per client id. Tokens are valid for an hour.
const tokenCache = cacheLib.newCache({
    size: 10,
    expire: 50 * 60
});

/**
 * Spotify Web API access with the client credentials from the xpHoot site config
 * (spotifyClientId, spotifyClientSecret). All functions return null when Spotify is not
 * configured or a request fails.
 */

const isConfigured = (siteConfig) => !!(siteConfig?.spotifyClientId && siteConfig.spotifyClientSecret);

/** A track by id (https://developer.spotify.com/documentation/web-api/reference/get-track). */
const getTrack = (siteConfig, id) => request(siteConfig, `https://api.spotify.com/v1/tracks/${encodeURIComponent(id)}`, {});

/** Searches tracks; returns Spotify's paging object for tracks, or null. */
const searchTracks = (siteConfig, text, start, count) => request(siteConfig, 'https://api.spotify.com/v1/search', {
    q: text,
    type: 'track',
    limit: String(count),
    offset: String(start)
})?.tracks ?? null;

const request = (siteConfig, url, params) => {
    const token = getToken(siteConfig);
    if (!token) {
        return null;
    }
    try {
        const response = httpClient.request({
            url,
            method: 'GET',
            connectTimeout: 5000,
            readTimeout: 10000,
            params,
            headers: {
                Authorization: `Bearer ${token}`
            }
        });
        if (response.status === 200) {
            return JSON.parse(response.body);
        }
        if (response.status === 401) {
            tokenCache.remove(siteConfig.spotifyClientId);
        }
        log.warning(`Spotify request failed with status ${response.status}: ${url}`);
    } catch (e) {
        log.error(`Spotify request failed: ${url}: ${e.message}`);
    }
    return null;
};

const getToken = (siteConfig) => {
    if (!isConfigured(siteConfig)) {
        return null;
    }
    const {spotifyClientId: clientId, spotifyClientSecret: clientSecret} = siteConfig;
    const token = tokenCache.get(clientId, () => requestToken(clientId, clientSecret) || '');
    if (!token) {
        tokenCache.remove(clientId); // don't cache failures
    }
    return token || null;
};

const requestToken = (clientId, clientSecret) => {
    try {
        const response = httpClient.request({
            url: 'https://accounts.spotify.com/api/token',
            method: 'POST',
            contentType: 'application/x-www-form-urlencoded',
            headers: {
                Accept: 'application/json'
            },
            connectTimeout: 5000,
            readTimeout: 10000,
            auth: {
                user: clientId,
                password: clientSecret
            },
            body: 'grant_type=client_credentials'
        });
        if (response.status === 200) {
            return JSON.parse(response.body).access_token;
        }
        log.warning(`Could not obtain a Spotify token, status ${response.status}`);
    } catch (e) {
        log.error(`Could not obtain a Spotify token: ${e.message}`);
    }
    return null;
};

exports.isConfigured = isConfigured;
exports.getTrack = getTrack;
exports.searchTracks = searchTracks;
