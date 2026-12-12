const cacheLib = require('/lib/cache');
const siteLib = require('/lib/xphoot/site');
const music = require('/lib/xphoot/music');
const http = require('/lib/xphoot/http');

// Preview URL per country and song id ('' for songs without a preview), so replayed quizzes do not ask Apple again
const previews = cacheLib.newCache({
    size: 1000,
    expire: 24 * 60 * 60
});
const FAILED = '\u0000';

/**
 * The 30 second preview URL of a song (songId), for questions with a song.
 * Responds with {url: null} when the song has no preview.
 */
exports.get = (req) => {
    const {songId} = req.params;
    if (!songId) {
        return http.error(400);
    }

    const siteConfig = siteLib.getSiteConfig();
    const key = `${music.country(siteConfig)}:${songId}`;
    const url = previews.get(key, () => {
        const song = music.getSong(siteConfig, songId);
        return song === null ? FAILED : song?.previewUrl || '';
    });
    if (url === FAILED) {
        previews.remove(key); // the request failed: ask again next time
    }

    return {
        contentType: 'application/json',
        headers: http.NO_CACHE,
        body: {
            url: url && url !== FAILED ? url : null
        }
    };
};
