const cacheLib = require('/lib/cache');
const siteLib = require('/lib/xphoot/site');
const spotify = require('/lib/xphoot/spotify');
const http = require('/lib/xphoot/http');

// Preview URL per track id ('' for tracks without a preview), so replayed quizzes do not ask Spotify again
const previews = cacheLib.newCache({
    size: 1000,
    expire: 60 * 60
});
const FAILED = '\u0000';

/**
 * The 30 second preview URL of a Spotify track, for questions with Spotify audio.
 * Responds with {url: null} when the track has no preview or Spotify is not configured.
 */
exports.get = (req) => {
    const {trackId} = req.params;
    if (!trackId) {
        return http.error(400);
    }

    const url = previews.get(trackId, () => {
        const track = spotify.getTrack(siteLib.getSiteConfig(), trackId);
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
