var cacheLib = require('/lib/cache');
var siteLib = require('/lib/xphoot/site');
var spotify = require('/lib/xphoot/spotify');
var http = require('/lib/xphoot/http');

// Selector options (as JSON) for tracks already looked up, by track id.
// Values are strings so nothing engine specific is kept in the Java-side cache.
var optionCache = cacheLib.newCache({
    size: 500,
    expire: 60 * 60
});

var SPOTIFY_ICON = {
    type: 'image/svg+xml',
    data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 168 168"><path fill="#1ED760" d="m83.996 0.277c-46.249 0-83.743 37.493-83.743 83.742 0 46.251 37.494 83.741 83.743 83.741 46.254 0 83.744-37.49 83.744-83.741 0-46.246-37.49-83.738-83.745-83.738l0.001-0.004zm38.404 120.78c-1.5 2.46-4.72 3.24-7.18 1.73-19.662-12.01-44.414-14.73-73.564-8.07-2.809 0.64-5.609-1.12-6.249-3.93-0.643-2.81 1.11-5.61 3.926-6.25 31.9-7.291 59.263-4.15 81.337 9.34 2.46 1.51 3.24 4.72 1.73 7.18zm10.25-22.805c-1.89 3.075-5.91 4.045-8.98 2.155-22.51-13.839-56.823-17.846-83.448-9.764-3.453 1.043-7.1-0.903-8.148-4.35-1.04-3.453 0.907-7.093 4.354-8.143 30.413-9.228 68.222-4.758 94.072 11.127 3.07 1.89 4.04 5.91 2.15 8.976v-0.001zm0.88-23.744c-26.99-16.031-71.52-17.505-97.289-9.684-4.138 1.255-8.514-1.081-9.768-5.219-1.254-4.14 1.08-8.513 5.221-9.771 29.581-8.98 78.756-7.245 109.83 11.202 3.73 2.209 4.95 7.016 2.74 10.733-2.2 3.722-7.02 4.949-10.73 2.739z"/></svg>'
};

/**
 * Content Studio custom selector (contentstudio.customselector) for Spotify tracks.
 * Spotify credentials come from the site config of the site the edited content belongs to.
 */
exports.get = function (req) {
    var params = req.params;
    var siteConfig = siteLib.getSiteConfigForContent(params.contentId, params.repository, params.branch);
    var ids = parseIds(params.ids);

    var hits;
    var total;
    if (!spotify.isConfigured(siteConfig)) {
        hits = ids.map(notConfiguredOption);
        total = hits.length;
    } else if (ids.length > 0) {
        hits = ids.map(function (id) {
            return getOption(siteConfig, id);
        }).filter(Boolean);
        total = hits.length;
    } else {
        var result = search(siteConfig, params.query, toInt(params.start, 0), toInt(params.count, 10));
        hits = result.hits;
        total = result.total;
    }

    return {
        contentType: 'application/json',
        headers: http.NO_CACHE,
        body: {
            total: total,
            count: hits.length,
            hits: hits
        }
    };
};

function getOption(siteConfig, id) {
    var cached = optionCache.getIfPresent(id);
    if (cached) {
        return JSON.parse(cached);
    }
    var track = spotify.getTrack(siteConfig, id);
    if (!track) {
        return null;
    }
    var option = toOption(track);
    optionCache.put(id, JSON.stringify(option));
    return option;
}

function search(siteConfig, text, start, count) {
    text = String(text || '').trim();
    var tracks = text ? spotify.searchTracks(siteConfig, text, start, count) : null;
    if (!tracks) {
        return {hits: [], total: 0};
    }
    var hits = tracks.items.map(function (track) {
        var option = toOption(track);
        optionCache.put(track.id, JSON.stringify(option));
        return option;
    });
    return {hits: hits, total: tracks.total};
}

function toOption(track) {
    var artist = track.artists && track.artists.length ? track.artists[0].name : '';
    var album = track.album && track.album.name ? track.album.name : '';
    var description = artist + (album ? ' - ' + album : '');
    var images = track.album && track.album.images;

    var option = {
        id: track.id,
        displayName: track.name,
        // a note marks tracks with a 30 second preview, which is what a question can play
        description: (track.preview_url ? '♫ ' : '') + description
    };
    if (images && images.length) {
        option.iconUrl = images[images.length - 1].url; // smallest image
    } else {
        option.icon = SPOTIFY_ICON;
    }
    return option;
}

function notConfiguredOption(id) {
    return {
        id: id,
        displayName: 'Spotify track not available',
        description: 'Set up the Spotify integration in the site configuration.',
        icon: SPOTIFY_ICON
    };
}

/** Selected ids come as a JSON array, a single id, or repeated parameters. */
function parseIds(ids) {
    if (!ids) {
        return [];
    }
    if (Array.isArray(ids)) {
        return ids.map(String);
    }
    var value = String(ids).trim();
    if (value.charAt(0) === '[') {
        try {
            return JSON.parse(value).map(String);
        } catch (e) {
            return [];
        }
    }
    return value.split(',').map(function (id) {
        return id.trim();
    }).filter(Boolean);
}

function toInt(value, fallback) {
    var number = parseInt(value, 10);
    return isNaN(number) ? fallback : number;
}
