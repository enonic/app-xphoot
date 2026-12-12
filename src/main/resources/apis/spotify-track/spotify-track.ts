import type {Request, Response} from '@enonic-types/core';
import {newCache} from '/lib/cache';
import {getSiteConfig} from '/lib/xphoot/site';
import {getTrack} from '/lib/xphoot/spotify';
import {error, NO_CACHE} from '/lib/xphoot/http';

// Preview URL per track id ('' for tracks without a preview), so replayed quizzes do not ask Spotify again
const previews = newCache({
    size: 1000,
    expire: 60 * 60
});
const FAILED = '\u0000';

/**
 * The 30 second preview URL of a Spotify track, for questions with Spotify audio.
 * Responds with {url: null} when the track has no preview or Spotify is not configured.
 */
export const get = (req: Request): Response => {
    const {trackId} = req.params as {trackId?: string}; // read as one value
    if (!trackId) {
        return error(400);
    }

    const url = previews.get<string>(trackId, () => {
        const track = getTrack(getSiteConfig(), trackId);
        return track ? track.preview_url || '' : FAILED;
    });
    if (url === FAILED) {
        previews.remove(trackId); // not configured or Spotify failed: ask again next time
    }

    return {
        contentType: 'application/json',
        headers: NO_CACHE,
        body: {
            url: url && url !== FAILED ? url : null
        }
    };
};
