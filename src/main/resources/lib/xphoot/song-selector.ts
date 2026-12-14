import type {Request, Response} from '@enonic-types/core';
import {newCache} from '/lib/cache';
import {apiUrl} from '/lib/xp/portal';
import {getSiteConfigForContent, type SiteConfig} from '/lib/xphoot/site';
import {NO_CACHE} from '/lib/xphoot/http';
import {parseIds, toInt, type SelectorOption, type SelectorParams, type SelectorResult} from '/lib/xphoot/selector';
import type {Song, SongService} from '/lib/xphoot/songs';

// Selector options (as JSON) for songs already looked up, by service, variant and song id
const optionCache = newCache({
    size: 1000,
    expire: 60 * 60
});

// The songs a search has found so far (as JSON), while an editor scrolls through them
const searchCache = newCache({
    size: 100,
    expire: 5 * 60
});

// Pages of the service's results asked for at most per request from Content Studio
const MAX_PAGES = 5;

interface Found {
    songs: Song[];
    next: number;
    more: boolean;
}

/**
 * A Content Studio custom selector (contentstudio.customselector) for songs with a 30 second preview
 * from a music service: the controller of the service's admin extension.
 */
export const songSelector = (service: SongService) => (req: Request): Response => {
    const params = req.params as SelectorParams; // only ids may come repeated
    const icon = iconUrl(service);
    const siteConfig = getSiteConfigForContent(params.contentId, params.repository, params.branch);
    const ids = parseIds(params.ids);

    let result: SelectorResult;
    if (ids.length > 0) {
        const hits = ids.map((id) => getOption(service, siteConfig, id, icon));
        result = {hits, total: hits.length};
    } else {
        result = search(service, siteConfig, params.query, toInt(params.start, 0), toInt(params.count, 10), icon);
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

/** The extension's icon (<extension>.svg next to its descriptor), served by XP. */
const iconUrl = (service: SongService) => apiUrl({
    api: 'admin:extension',
    path: 'icon',
    params: {
        app: app.name,
        extension: service.extension
    }
});

const cacheKey = (service: SongService, siteConfig: SiteConfig | null, id: string) =>
    `${service.extension}:${service.variant(siteConfig)}:${id}`;

const getOption = (service: SongService, siteConfig: SiteConfig | null, id: string, icon: string): SelectorOption => {
    const key = cacheKey(service, siteConfig, id);
    const cached = optionCache.getIfPresent<string>(key);
    if (cached) {
        return JSON.parse(cached);
    }
    const song = service.getSong(siteConfig, id);
    if (!song) {
        // keep the selection visible, so it can be removed or the service tried again later
        return song === null
            ? {id, displayName: 'Song not available right now', description: `${service.name} did not answer. Try again later.`, iconUrl: icon}
            : {id, ...service.missing, iconUrl: icon};
    }
    const option = toOption(song, icon);
    optionCache.put(key, JSON.stringify(option));
    return option;
};

/**
 * Content Studio pages through the hits it is given, so start counts songs with a preview. The services
 * page through all their results, also those without: their pages are gathered until there are enough
 * songs, also past pages with none.
 */
const search = (
    service: SongService, siteConfig: SiteConfig | null, query: string | undefined, start: number, count: number, icon: string
): SelectorResult => {
    const text = String(query || '').trim().substring(0, 100); // the services do not search more
    if (!text) {
        return {hits: [], total: 0};
    }
    const key = cacheKey(service, siteConfig, `search:${text}`);
    const cached = searchCache.getIfPresent<string>(key);
    const found: Found = cached ? JSON.parse(cached) : {songs: [], next: 0, more: true};
    let changed = false;
    let failed = false;
    for (let pages = 0; found.more && found.songs.length < start + count && pages < MAX_PAGES; pages++) {
        const page = service.searchSongs(siteConfig, text, found.next, Math.max(count, 1));
        if (!page) {
            failed = true; // the service did not answer: what was found, and maybe more later
            break;
        }
        found.songs.push(...page.songs);
        found.more = page.more && page.next > found.next;
        found.next = page.next;
        changed = true;
    }
    if (changed) {
        searchCache.put(key, JSON.stringify(found));
    }
    const hits = found.songs.slice(start, start + count).map((song) => {
        const option = toOption(song, icon);
        optionCache.put(cacheKey(service, siteConfig, option.id), JSON.stringify(option));
        return option;
    });
    // tells Content Studio to ask for more while there may be more; not while the service does not answer
    const more = found.songs.length > start + count || (found.more && !failed);
    return {hits, total: start + hits.length + (more ? count : 0)};
};

const toOption = (song: Song, icon: string): SelectorOption => ({
    id: song.id,
    displayName: song.title,
    description: [song.artist, song.album].filter(Boolean).join(' - ') + (song.previewUrl ? '' : ' (no preview)'),
    iconUrl: song.artworkUrl || icon
});
