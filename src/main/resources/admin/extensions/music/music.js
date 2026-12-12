const cacheLib = require('/lib/cache');
const portalLib = require('/lib/xp/portal');
const siteLib = require('/lib/xphoot/site');
const music = require('/lib/xphoot/music');
const http = require('/lib/xphoot/http');
const {parseIds, toInt} = require('/lib/xphoot/selector');

// Selector options (as JSON) for songs already looked up, by country and song id
const optionCache = cacheLib.newCache({
    size: 500,
    expire: 60 * 60
});

/**
 * Content Studio custom selector (contentstudio.customselector) for songs with a 30 second preview,
 * from the store of the site's music country.
 */
exports.get = (req) => {
    const {params} = req;
    const icon = iconUrl();
    const siteConfig = siteLib.getSiteConfigForContent(params.contentId, params.repository, params.branch);
    const ids = parseIds(params.ids);

    let result;
    if (ids.length > 0) {
        const hits = ids.map((id) => getOption(siteConfig, id, icon));
        result = {hits, total: hits.length};
    } else {
        result = search(siteConfig, params.query, toInt(params.start, 0), toInt(params.count, 10), icon);
    }
    const {hits, total} = result;

    return {
        contentType: 'application/json',
        headers: http.NO_CACHE,
        body: {
            total,
            count: hits.length,
            hits
        }
    };
};

/** A music note, served by XP as this extension's icon (music.svg next to its descriptor). */
const iconUrl = () => portalLib.apiUrl({
    api: 'admin:extension',
    path: 'icon',
    params: {
        app: app.name,
        extension: 'music'
    }
});

const getOption = (siteConfig, id, icon) => {
    const key = `${music.country(siteConfig)}:${id}`;
    const cached = optionCache.getIfPresent(key);
    if (cached) {
        return JSON.parse(cached);
    }
    const song = music.getSong(siteConfig, id);
    if (!song) {
        // keep the selection visible, so it can be removed or the store tried again later
        return unavailableOption(id, icon, song === null);
    }
    const option = toOption(song, icon);
    optionCache.put(key, JSON.stringify(option));
    return option;
};

const search = (siteConfig, query, start, count, icon) => {
    const text = String(query || '').trim().substring(0, 100); // the store does not search more
    const result = text ? music.searchSongs(siteConfig, text, start, count) : null;
    if (!result) {
        return {hits: [], total: 0};
    }
    const hits = result.songs.map((song) => {
        const option = toOption(song, icon);
        optionCache.put(`${music.country(siteConfig)}:${option.id}`, JSON.stringify(option));
        return option;
    });
    // tells Content Studio to ask for more while the store may have more
    return {hits, total: start + hits.length + (result.more ? count : 0)};
};

const toOption = (song, icon) => ({
    id: String(song.trackId),
    displayName: song.trackName,
    description: [song.artistName, song.collectionName].filter(Boolean).join(' - ')
                 + (song.previewUrl ? '' : ' (no preview)'),
    iconUrl: song.artworkUrl60 || song.artworkUrl100 || icon
});

const unavailableOption = (id, icon, failed) => ({
    id,
    displayName: failed ? 'Song not available right now' : 'Song not in this store',
    description: failed ? 'Apple Music did not answer. Try again later.'
                        : 'Pick another song, or check the music country in the site configuration.',
    iconUrl: icon
});
