const cacheLib = require('/lib/cache');
const portalLib = require('/lib/xp/portal');
const siteLib = require('/lib/xphoot/site');
const spotify = require('/lib/xphoot/spotify');
const http = require('/lib/xphoot/http');

// Selector options (as JSON) for tracks already looked up, by track id.
// Values are strings so nothing engine specific is kept in the Java-side cache.
const optionCache = cacheLib.newCache({
    size: 500,
    expire: 60 * 60
});

/**
 * Content Studio custom selector (contentstudio.customselector) for Spotify tracks.
 * Spotify credentials come from the site config of the site the edited content belongs to.
 */
exports.get = (req) => {
    const {params} = req;
    const icon = iconUrl();
    const siteConfig = siteLib.getSiteConfigForContent(params.contentId, params.repository, params.branch);
    const ids = parseIds(params.ids);

    let result;
    if (!spotify.isConfigured(siteConfig)) {
        result = toResult(ids.map((id) => notConfiguredOption(id, icon)));
    } else if (ids.length > 0) {
        result = toResult(ids.map((id) => getOption(siteConfig, id, icon)).filter(Boolean));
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

const toResult = (hits) => ({hits, total: hits.length});

/** The Spotify logo, served by XP as this extension's icon (spotify.svg next to its descriptor). */
const iconUrl = () => portalLib.apiUrl({
    api: 'admin:extension',
    path: 'icon',
    params: {
        app: app.name,
        extension: 'spotify'
    }
});

const getOption = (siteConfig, id, icon) => {
    const cached = optionCache.getIfPresent(id);
    if (cached) {
        return JSON.parse(cached);
    }
    const track = spotify.getTrack(siteConfig, id);
    if (!track) {
        return null;
    }
    const option = toOption(track, icon);
    optionCache.put(id, JSON.stringify(option));
    return option;
};

const search = (siteConfig, query, start, count, icon) => {
    const text = String(query || '').trim();
    const tracks = text ? spotify.searchTracks(siteConfig, text, start, count) : null;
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

const toOption = (track, icon) => {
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
        iconUrl: images?.length ? images.at(-1).url : icon
    };
};

const notConfiguredOption = (id, icon) => ({
    id,
    displayName: 'Spotify track not available',
    description: 'Set up the Spotify integration in the site configuration.',
    iconUrl: icon
});

/** Selected ids come as a JSON array, a single id, or repeated parameters. */
const parseIds = (ids) => {
    if (!ids) {
        return [];
    }
    if (Array.isArray(ids)) {
        return ids.map(String);
    }
    const value = String(ids).trim();
    if (value.startsWith('[')) {
        try {
            return JSON.parse(value).map(String);
        } catch (e) {
            return [];
        }
    }
    return value.split(',').map((id) => id.trim()).filter(Boolean);
};

const toInt = (value, fallback) => {
    const number = parseInt(value, 10);
    return Number.isNaN(number) ? fallback : number;
};
