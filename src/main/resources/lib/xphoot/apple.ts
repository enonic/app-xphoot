import {request as httpRequest} from '/lib/http-client';
import type {SiteConfig} from '/lib/xphoot/site';
import type {Song, SongPage, SongService} from '/lib/xphoot/songs';

/**
 * Songs and their 30 second previews from Apple's iTunes Search API
 * (https://performance-partners.apple.com/search-api). No account or key is needed.
 * Songs are looked up in the store of the site's music country (musicCountry in the site config, US by default).
 * Functions return null when a request fails.
 */

/** A song from the iTunes Search API, with the fields the app uses. */
interface AppleSong {
    kind: string;
    trackId: number;
    trackName: string;
    artistName?: string;
    collectionName?: string;
    previewUrl?: string;
    artworkUrl60?: string;
    artworkUrl100?: string;
}

interface SearchResult {
    results?: AppleSong[];
}

const DEFAULT_COUNTRY = 'US';

// Apple returns at most 200 songs per search
const MAX_RESULTS = 200;

const country = (siteConfig: SiteConfig | null | undefined) => {
    const value = String(siteConfig?.musicCountry ?? '').trim().toUpperCase();
    return /^[A-Z]{2}$/.test(value) ? value : DEFAULT_COUNTRY;
};

/**
 * A song by its id; false when the store does not have it, null when the request fails.
 * Stores differ, so a song missing from the site's store is looked up in the US store too:
 * previews play everywhere.
 */
const getSong = (siteConfig: SiteConfig | null, id: string): Song | false | null => {
    const song = getAppleSong(siteConfig, id);
    return song ? toSong(song) : song;
};

const getAppleSong = (siteConfig: SiteConfig | null, id: string): AppleSong | false | null => {
    if (!/^\d+$/.test(String(id))) {
        return false;
    }
    const lookup = (store: string) => {
        const result = request('https://itunes.apple.com/lookup', {id: String(id), entity: 'song', country: store});
        return result ? (result.results ?? []).find((item) => item.kind === 'song') ?? false : null;
    };
    const store = country(siteConfig);
    const song = lookup(store);
    return song === false && store !== DEFAULT_COUNTRY ? lookup(DEFAULT_COUNTRY) : song;
};

/**
 * Songs with a preview matching a text: the results from start, at most count of them. Apple has no
 * offset, so it is asked for all results up to the page's end.
 */
const searchSongs = (siteConfig: SiteConfig | null, text: string, start: number, count: number): SongPage | null => {
    const limit = Math.min(start + count, MAX_RESULTS);
    if (limit <= start) {
        return {songs: [], next: start, more: false};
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
        songs: results.slice(start).filter((song) => song.kind === 'song' && song.previewUrl).map(toSong),
        next: Math.max(start, results.length),
        more: results.length === limit && limit < MAX_RESULTS
    };
};

const toSong = (song: AppleSong): Song => ({
    id: String(song.trackId),
    title: song.trackName,
    artist: song.artistName,
    album: song.collectionName,
    previewUrl: song.previewUrl,
    artworkUrl: song.artworkUrl60 || song.artworkUrl100
});

const request = (url: string, params: Record<string, string>): SearchResult | null => {
    try {
        const response = httpRequest({
            url,
            method: 'GET',
            connectionTimeout: 5000,
            readTimeout: 10000,
            params
        });
        if (response.status === 200) {
            return JSON.parse(response.body!);
        }
        log.warning(`Apple music request failed with status ${response.status}: ${url}`);
    } catch (e) {
        log.error(`Apple music request failed: ${url}: ${(e as Error).message}`);
    }
    return null;
};

export const apple: SongService = {
    name: 'Apple Music',
    extension: 'music',
    previewTtl: 24 * 60 * 60, // preview URLs stay the same
    variant: country,
    getSong,
    searchSongs,
    missing: {
        displayName: 'Song not in this store',
        description: 'Pick another song, or check the music country in the site configuration.'
    }
};
