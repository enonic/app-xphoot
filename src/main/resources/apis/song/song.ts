import type {Request, Response} from '@enonic-types/core';
import {newCache} from '/lib/cache';
import {getSiteConfig} from '/lib/xphoot/site';
import {country, getSong} from '/lib/xphoot/music';
import {error, NO_CACHE} from '/lib/xphoot/http';

// Preview URL per country and song id ('' for songs without a preview), so replayed quizzes do not ask Apple again
const previews = newCache({
    size: 1000,
    expire: 24 * 60 * 60
});
const FAILED = '\u0000';

/**
 * The 30 second preview URL of a song (songId), for questions with a song.
 * Responds with {url: null} when the song has no preview.
 */
export const get = (req: Request): Response => {
    const {songId} = req.params as {songId?: string}; // read as one value
    if (!songId) {
        return error(400);
    }

    const siteConfig = getSiteConfig();
    const key = `${country(siteConfig)}:${songId}`;
    const url = previews.get<string>(key, () => {
        const song = getSong(siteConfig, songId);
        return song === null ? FAILED : (song && song.previewUrl) || '';
    });
    if (url === FAILED) {
        previews.remove(key); // the request failed: ask again next time
    }

    return {
        contentType: 'application/json',
        headers: NO_CACHE,
        body: {
            url: url && url !== FAILED ? url : null
        }
    };
};
