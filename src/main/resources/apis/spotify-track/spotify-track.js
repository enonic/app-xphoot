var siteLib = require('/lib/xphoot/site');
var spotify = require('/lib/xphoot/spotify');

/**
 * The 30 second preview URL of a Spotify track, for questions with Spotify audio.
 * Responds with {url: null} when the track has no preview or Spotify is not configured.
 */
exports.get = function (req) {
    var trackId = req.params.trackId;
    if (!trackId) {
        return {
            status: 400
        };
    }

    var track = spotify.getTrack(siteLib.getSiteConfig(), trackId);

    return {
        contentType: 'application/json',
        body: {
            url: track && track.preview_url ? track.preview_url : null
        }
    };
};
