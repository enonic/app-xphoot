import type {Request, Response} from '@enonic-types/core';
import {newCache} from '/lib/cache';
import {apiUrl} from '/lib/xp/portal';
import {getSiteConfigForContent, type SiteConfig} from '/lib/xphoot/site';
import {getTrack, isConfigured, searchTracks, type Track} from '/lib/xphoot/spotify';
import {NO_CACHE} from '/lib/xphoot/http';
import {parseIds, toInt, type SelectorOption, type SelectorParams, type SelectorResult} from '/lib/xphoot/selector';

// Selector options (as JSON) for tracks already looked up, by track id.
// Values are strings so nothing engine specific is kept in the Java-side cache.
const optionCache = newCache({
    size: 500,
    expire: 60 * 60
});

/**
 * Content Studio custom selector (contentstudio.customselector) for Spotify tracks.
 * Spotify credentials come from the site config of the site the edited content belongs to.
 */
export const get = (req: Request): Response => {
    const params = req.params as SelectorParams; // only ids may come repeated
    const icon = iconUrl();
    const siteConfig = getSiteConfigForContent(params.contentId, params.repository, params.branch);
    const ids = parseIds(params.ids);

    let result: SelectorResult;
    if (!isConfigured(siteConfig)) {
        result = toResult(ids.map((id) => notConfiguredOption(id, icon)));
    } else if (ids.length > 0) {
        result = toResult(ids.map((id) => getOption(siteConfig, id, icon)).filter((option) => option !== null));
    } else {
        result = search(siteConfig, params.query, toInt(params.start, 0), toInt(params.count, 10), icon);
    }
    const {hits, total} = result;

    return {
        contentType: 'application/json',
        headers: NO_CACHE,
        body: {
            total,
            count: hits.length,
            hits
        }
    };
};

const toResult = (hits: SelectorOption[]): SelectorResult => ({hits, total: hits.length});

/** The Spotify logo, served by XP as this extension's icon (spotify.svg next to its descriptor). */
const iconUrl = () => apiUrl({
    api: 'admin:extension',
    path: 'icon',
    params: {
        app: app.name,
        extension: 'spotify'
    }
});

const getOption = (siteConfig: SiteConfig, id: string, icon: string): SelectorOption | null => {
    const cached = optionCache.getIfPresent<string>(id);
    if (cached) {
        return JSON.parse(cached);
    }
    const track = getTrack(siteConfig, id);
    if (!track) {
        return null;
    }
    const option = toOption(track, icon);
    optionCache.put(id, JSON.stringify(option));
    return option;
};

const search = (
    siteConfig: SiteConfig, query: string | undefined, start: number, count: number, icon: string
): SelectorResult => {
    const text = String(query || '').trim();
    const tracks = text ? searchTracks(siteConfig, text, start, count) : null;
    if (!tracks) {
        return {hits: [], total: 0};
    }
    const hits = tracks.items.map((track) => {
        const option = toOption(track, icon);
        optionCache.put(track.id, JSON.stringify(option));
        return option;
    });
    return {hits, total: tracks.total};
};

const toOption = (track: Track, icon: string): SelectorOption => {
    const artist = track.artists?.[0]?.name || '';
    const album = track.album?.name || '';
    const images = track.album?.images;
    const description = album ? `${artist} - ${album}` : artist;

    return {
        id: track.id,
        displayName: track.name,
        // a note marks tracks with a 30 second preview, which is what a question can play
        description: (track.preview_url ? '♫ ' : '') + description,
        // the album cover (smallest image), or the Spotify logo
        iconUrl: images?.length ? images.at(-1)!.url : icon
    };
};

const notConfiguredOption = (id: string, icon: string): SelectorOption => ({
    id,
    displayName: 'Spotify track not available',
    description: 'Set up the Spotify integration in the site configuration.',
    iconUrl: icon
});
