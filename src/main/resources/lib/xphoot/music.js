const httpClient = require('/lib/http-client');

/**
 * Songs and their 30 second previews from Apple's iTunes Search API
 * (https://performance-partners.apple.com/search-api). No account or key is needed.
 * Songs are looked up in the store of the site's music country (musicCountry in the site config, US by default).
 * Functions return null when a request fails.
 */

const DEFAULT_COUNTRY = 'US';

// Apple returns at most 200 songs per search
const MAX_RESULTS = 200;

const country = (siteConfig) => {
    const value = String(siteConfig?.musicCountry ?? '').trim().toUpperCase();
    return /^[A-Z]{2}$/.test(value) ? value : DEFAULT_COUNTRY;
};

/**
 * A song by its id; false when the store does not have it, null when the request fails.
 * Stores differ, so a song missing from the site's store is looked up in the US store too:
 * previews play everywhere.
 */
const getSong = (siteConfig, id) => {
    if (!/^\d+$/.test(String(id))) {
        return false;
    }
    const lookup = (store) => {
        const result = request('https://itunes.apple.com/lookup', {id: String(id), entity: 'song', country: store});
        return result ? (result.results ?? []).find((item) => item.kind === 'song') ?? false : null;
    };
    const store = country(siteConfig);
    const song = lookup(store);
    return song === false && store !== DEFAULT_COUNTRY ? lookup(DEFAULT_COUNTRY) : song;
};

/**
 * Songs with a preview matching a text, as {songs, more}: the songs from start, at most count of them,
 * and whether there may be more.
 */
const searchSongs = (siteConfig, text, start, count) => {
    const limit = Math.min(start + count, MAX_RESULTS);
    if (limit <= start) {
        return {songs: [], more: false};
    }
    const result = request('https://itunes.apple.com/search', {
        term: text,
        media: 'music',
        entity: 'song',
        limit: String(limit),
        country: country(siteConfig)
    });
    if (!result) {
        return null;
    }
    const results = result.results ?? [];
    return {
        songs: results.slice(start).filter((song) => song.kind === 'song' && song.previewUrl),
        more: results.length === limit && limit < MAX_RESULTS
    };
};

const request = (url, params) => {
    try {
        const response = httpClient.request({
            url,
            method: 'GET',
            connectTimeout: 5000,
            readTimeout: 10000,
            params
        });
        if (response.status === 200) {
            return JSON.parse(response.body);
        }
        log.warning(`Apple music request failed with status ${response.status}: ${url}`);
    } catch (e) {
        log.error(`Apple music request failed: ${url}: ${e.message}`);
    }
    return null;
};

exports.getSong = getSong;
exports.searchSongs = searchSongs;
exports.country = country;
