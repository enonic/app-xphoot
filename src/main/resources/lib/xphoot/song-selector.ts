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

const search = (
    service: SongService, siteConfig: SiteConfig | null, query: string | undefined, start: number, count: number, icon: string
): SelectorResult => {
    const text = String(query || '').trim().substring(0, 100); // the services do not search more
    const result = text ? service.searchSongs(siteConfig, text, start, count) : null;
    if (!result) {
        return {hits: [], total: 0};
    }
    const hits = result.songs.map((song) => {
        const option = toOption(song, icon);
        optionCache.put(cacheKey(service, siteConfig, option.id), JSON.stringify(option));
        return option;
    });
    // tells Content Studio to ask for more while the service may have more
    return {hits, total: start + hits.length + (result.more ? count : 0)};
};

const toOption = (song: Song, icon: string): SelectorOption => ({
    id: song.id,
    displayName: song.title,
    description: [song.artist, song.album].filter(Boolean).join(' - ') + (song.previewUrl ? '' : ' (no preview)'),
    iconUrl: song.artworkUrl || icon
});
