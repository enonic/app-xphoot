var siteLib = require('/lib/xphoot/site');
var httpClient = require('/lib/http-client');
var cacheLib = require('/lib/cache');

var trackIdCache = cacheLib.newCache({
    size: 100
});

var searchQueriesCache = cacheLib.newCache({
    size: 100,
    expire: 60 * 10
});

var authTokenCache = cacheLib.newCache({
    size: 10,
    expire: 3600
});

var SPOTIFY_ICON = {
    type: 'image/svg+xml',
    data: '<svg xmlns="http://www.w3.org/2000/svg" height="168px" width="168px" version="1.1" viewBox="0 0 168 168"> <path fill="#1ED760" d="m83.996 0.277c-46.249 0-83.743 37.493-83.743 83.742 0 46.251 37.494 83.741 83.743 83.741 46.254 0 83.744-37.49 83.744-83.741 0-46.246-37.49-83.738-83.745-83.738l0.001-0.004zm38.404 120.78c-1.5 2.46-4.72 3.24-7.18 1.73-19.662-12.01-44.414-14.73-73.564-8.07-2.809 0.64-5.609-1.12-6.249-3.93-0.643-2.81 1.11-5.61 3.926-6.25 31.9-7.291 59.263-4.15 81.337 9.34 2.46 1.51 3.24 4.72 1.73 7.18zm10.25-22.805c-1.89 3.075-5.91 4.045-8.98 2.155-22.51-13.839-56.823-17.846-83.448-9.764-3.453 1.043-7.1-0.903-8.148-4.35-1.04-3.453 0.907-7.093 4.354-8.143 30.413-9.228 68.222-4.758 94.072 11.127 3.07 1.89 4.04 5.91 2.15 8.976v-0.001zm0.88-23.744c-26.99-16.031-71.52-17.505-97.289-9.684-4.138 1.255-8.514-1.081-9.768-5.219-1.254-4.14 1.08-8.513 5.221-9.771 29.581-8.98 78.756-7.245 109.83 11.202 3.73 2.209 4.95 7.016 2.74 10.733-2.2 3.722-7.02 4.949-10.73 2.739z"/></svg>'
};

/**
 * Content Studio custom selector (contentstudio.customselector) for Spotify tracks.
 * Spotify credentials come from the site config of the site the edited content belongs to.
 */
function handleGet(req) {
    var params = req.params;
    var siteConfig = siteLib.getSiteConfigForContent(params.contentId, params.repository, params.branch) || {};
    var authToken = getSpotifyToken(siteConfig);

    var ids;
    try {
        ids = JSON.parse(params.ids) || []
    } catch (e) {
        ids = [];
    }
    if (!authToken) {
        if (ids.length === 0) {
            return {
                contentType: 'application/json',
                body: {
                    count: 0,
                    total: 0,
                    hits: []
                }
            };
        } else {
            return {
                contentType: 'application/json',
                body: getSpotifyNotConfiguredResponse(ids)
            }
        }
    }

    var tracks;
    if (ids.length > 0) {
        tracks = getTracks(ids, authToken);
    } else {
        tracks = searchTracks(params.query, params.start || 0, params.count || 10, authToken);
    }

    return {
        contentType: 'application/json',
        body: tracks
    }
}

exports.get = handleGet;

function getSpotifyNotConfiguredResponse(ids) {
    return {
        count: ids.length,
        total: ids.length,
        hits: ids.map(function (id) {
            return {
                id: id,
                displayName: 'Spotify track not available.',
                description: 'Set up Spotify integration in the Site configuration.',
                icon: SPOTIFY_ICON
            };
        })
    };
}

function getTracks(ids, authToken) {
    var tracks = [];

    for (var i = 0; i < ids.length; i++) {
        var id = ids[i];

        var track = trackIdCache.get(id, function () {
            var spotifyResponse = fetchSpotifyTrackById(id, authToken);
            return spotifyResponse ? parseTrackResults(spotifyResponse) : null;
        });

        if (track) {
            tracks.push(track);
        }
    }

    return {
        count: tracks.length,
        total: tracks.length,
        hits: tracks
    };
}

function searchTracks(text, start, count, authToken) {
    text = (text || '').trim();
    if (!text) {
        return {
            count: 0,
            total: 0,
            hits: []
        };
    }

    return searchQueriesCache.get(searchKey(text, start, count), function () {
        var spotifyResponse = searchSpotifyTracks(text, start, count, authToken);
        return parseSearchResults(spotifyResponse);
    });
}

function searchKey(text, start, count) {
    return start + '-' + count + '-' + text;
}

function fetchSpotifyTrackById(id, authToken) {
    log.info('Fetching Spotify tack by id: ' + id);
    try {
        var response = httpClient.request({
            url: 'https://api.spotify.com/v1/tracks/',
            method: 'GET',
            contentType: 'application/json',
            connectTimeout: 5000,
            readTimeout: 10000,
            params: {
                'ids': id
            },
            headers: {
                'Authorization': 'Bearer ' + authToken
            }
        });
        if (response.status === 200) {
            return JSON.parse(response.body);
        }

    } catch (e) {
        log.error('Could not retrieve spotify track', e);
    }

    return null;
}

function searchSpotifyTracks(text, start, count, authToken) {
    if (!text) {
        return noTracks();
    }

    log.info('Querying Spotify: ' + start + ' + ' + count + ' "' + text + '"');
    try {
        if (text.length > 1) {
            text += '*';
        }
        var response = httpClient.request({
            url: 'https://api.spotify.com/v1/search',
            method: 'GET',
            contentType: 'application/json',
            connectTimeout: 5000,
            readTimeout: 10000,
            params: {
                'q': text,
                'type': 'track,artist',
                'limit': count,
                'offset': start
            },
            headers: {
                'Authorization': 'Bearer ' + authToken
            }
        });

        if (response.status === 200) {
            return JSON.parse(response.body);
        }

    } catch (e) {
        log.error('Could not search for spotify tracks: ', e);
    }

    return noTracks();
}

function getSpotifyToken(siteConfig) {
    var clientId = siteConfig.spotifyClientId;
    var clientSecret = siteConfig.spotifyClientSecret;

    if (!clientId || !clientSecret) {
        log.warning('Spotify integration not configured for this site.');
        return false;
    }

    var result = authTokenCache.get(clientId, function () {
        return requestSpotifyToken(clientId, clientSecret) || false;
    });

    if (!result) {
        authTokenCache.remove(clientId);
    }
    return result;
}

function requestSpotifyToken(clientId, clientSecret) {
    try {
        var response = httpClient.request({
            url: 'https://accounts.spotify.com/api/token',
            method: 'POST',
            contentType: 'application/x-www-form-urlencoded',
            headers: {
                'Accept': 'application/json'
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
            var tokenResponse = JSON.parse(response.body);
            return tokenResponse && tokenResponse.access_token;
        }
    } catch (e) {
        log.error('Could not obtain spotify token: ', e);
    }
    return null;
}

function noTracks() {
    return {
        "tracks": {
            "items": [],
            "total": 0
        }
    };
}

function parseSearchResults(resp) {
    var options = [];
    var tracks = resp.tracks.items, i, option, track;
    for (i = 0; i < tracks.length; i++) {
        track = tracks[i];
        option = trackIdCache.get(track.id, function () {
            return parseTrack(track);
        });
        options.push(option);
    }

    return {
        count: resp.tracks.items.length,
        total: resp.tracks.total,
        hits: options
    };
}

function parseTrackResults(resp) {
    var tracks = resp.tracks;
    if (tracks && tracks.length === 0) {
        return null;
    }
    return parseTrack(tracks[0]);
}

function parseTrack(spotifyTrack) {
    var option = {};
    option.id = spotifyTrack.id;
    option.displayName = spotifyTrack.name;

    var artist = spotifyTrack.artists && spotifyTrack.artists.length > 0 ? spotifyTrack.artists[0].name : '';
    var album = spotifyTrack.album && spotifyTrack.album.name ? spotifyTrack.album.name : '';
    option.description = artist + (album ? ' - ' + album : '');
    if (spotifyTrack.preview_url) {
        option.description = '\u266B ' + option.description;
    }

    if (spotifyTrack.album && spotifyTrack.album.images && spotifyTrack.album.images.length > 0) {
        option.iconUrl = spotifyTrack.album.images[0].url;
    } else {
        option.icon = SPOTIFY_ICON;
    }

    return option;
}
