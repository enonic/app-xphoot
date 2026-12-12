var cacheLib = require('/lib/cache');
var siteLib = require('/lib/xphoot/site');
var spotify = require('/lib/xphoot/spotify');
var http = require('/lib/xphoot/http');

// Preview URL per track id ('' for tracks without a preview), so replayed quizzes do not ask Spotify again
var previews = cacheLib.newCache({
    size: 1000,
    expire: 60 * 60
});
var FAILED = '\u0000';

/**
 * The 30 second preview URL of a Spotify track, for questions with Spotify audio.
 * Responds with {url: null} when the track has no preview or Spotify is not configured.
 */
exports.get = function (req) {
    var trackId = req.params.trackId;
    if (!trackId) {
        return http.error(400);
    }

    var url = previews.get(trackId, function () {
        var track = spotify.getTrack(siteLib.getSiteConfig(), trackId);
        return track ? track.preview_url || '' : FAILED;
    });
    if (url === FAILED) {
        previews.remove(trackId); // not configured or Spotify failed: ask again next time
    }

    return {
        contentType: 'application/json',
        headers: http.NO_CACHE,
        body: {
            url: url && url !== FAILED ? url : null
        }
    };
};
