var cacheLib = require('/lib/cache');
var portalLib = require('/lib/xp/portal');
var siteLib = require('/lib/xphoot/site');
var spotify = require('/lib/xphoot/spotify');
var http = require('/lib/xphoot/http');

// Selector options (as JSON) for tracks already looked up, by track id.
// Values are strings so nothing engine specific is kept in the Java-side cache.
var optionCache = cacheLib.newCache({
    size: 500,
    expire: 60 * 60
});

/**
 * Content Studio custom selector (contentstudio.customselector) for Spotify tracks.
 * Spotify credentials come from the site config of the site the edited content belongs to.
 */
exports.get = function (req) {
    var params = req.params;
    var icon = iconUrl();
    var siteConfig = siteLib.getSiteConfigForContent(params.contentId, params.repository, params.branch);
    var ids = parseIds(params.ids);

    var hits;
    var total;
    if (!spotify.isConfigured(siteConfig)) {
        hits = ids.map(function (id) {
            return notConfiguredOption(id, icon);
        });
        total = hits.length;
    } else if (ids.length > 0) {
        hits = ids.map(function (id) {
            return getOption(siteConfig, id, icon);
        }).filter(Boolean);
        total = hits.length;
    } else {
        var result = search(siteConfig, params.query, toInt(params.start, 0), toInt(params.count, 10), icon);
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

/** The Spotify logo, served by XP as this extension's icon (spotify.svg next to its descriptor). */
function iconUrl() {
    return portalLib.apiUrl({
        api: 'admin:extension',
        path: 'icon',
        params: {
            app: app.name,
            extension: 'spotify'
        }
    });
}

function getOption(siteConfig, id, icon) {
    var cached = optionCache.getIfPresent(id);
    if (cached) {
        return JSON.parse(cached);
    }
    var track = spotify.getTrack(siteConfig, id);
    if (!track) {
        return null;
    }
    var option = toOption(track, icon);
    optionCache.put(id, JSON.stringify(option));
    return option;
}

function search(siteConfig, text, start, count, icon) {
    text = String(text || '').trim();
    var tracks = text ? spotify.searchTracks(siteConfig, text, start, count) : null;
    if (!tracks) {
        return {hits: [], total: 0};
    }
    var hits = tracks.items.map(function (track) {
        var option = toOption(track, icon);
        optionCache.put(track.id, JSON.stringify(option));
        return option;
    });
    return {hits: hits, total: tracks.total};
}

function toOption(track, icon) {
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
    // the album cover (smallest image), or the Spotify logo
    option.iconUrl = images && images.length ? images[images.length - 1].url : icon;
    return option;
}

function notConfiguredOption(id, icon) {
    return {
        id: id,
        displayName: 'Spotify track not available',
        description: 'Set up the Spotify integration in the site configuration.',
        iconUrl: icon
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
