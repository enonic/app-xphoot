import {request as httpRequest} from '/lib/http-client';
import type {Song, SongPage, SongService} from '/lib/xphoot/songs';

/**
 * Songs and their 30 second previews from Deezer's API (https://developers.deezer.com/api). No account
 * or key is needed. Preview URLs are signed and expire after about 15 minutes, so they are looked up
 * when a question is played and kept for 10 minutes at most.
 */

/** A track from Deezer's API, with the fields the app uses. */
interface DeezerTrack {
    id: number;
    title: string;
    readable?: boolean;
    preview?: string;
    artist?: {name?: string};
    album?: {title?: string; cover_small?: string};
}

/** Deezer answers errors with status 200 and an error object, e.g. code 800 for an unknown id. */
interface DeezerError {
    error?: {code?: number; message?: string};
}

// Deezer returns at most 100 tracks per request
const MAX_COUNT = 100;
const NOT_FOUND = 800;

const getSong = (_siteConfig: unknown, id: string): Song | false | null => {
    if (!/^\d+$/.test(String(id))) {
        return false;
    }
    const track = request<DeezerTrack>(`https://api.deezer.com/track/${id}`, {});
    return track ? toSong(track) : track;
};

const searchSongs = (_siteConfig: unknown, text: string, start: number, count: number): SongPage | null => {
    const limit = Math.min(count, MAX_COUNT);
    if (limit <= 0) {
        return {songs: [], next: start, more: false};
    }
    const result = request<{data?: DeezerTrack[]; next?: string}>('https://api.deezer.com/search', {
        q: text,
        index: String(start),
        limit: String(limit)
    });
    if (!result) {
        return null;
    }
    const tracks = result.data ?? [];
    return {
        songs: tracks.filter((track) => track.readable !== false && track.preview).map(toSong),
        next: start + tracks.length,
        more: !!result.next && tracks.length > 0
    };
};

const toSong = (track: DeezerTrack): Song => ({
    id: String(track.id),
    title: track.title,
    artist: track.artist?.name,
    album: track.album?.title,
    previewUrl: track.readable === false ? undefined : track.preview || undefined,
    artworkUrl: track.album?.cover_small
});

/** The answer, false for an unknown id, null when the request fails. */
const request = <T>(url: string, params: Record<string, string>): T | false | null => {
    try {
        const response = httpRequest({
            url,
            method: 'GET',
            connectionTimeout: 5000,
            readTimeout: 10000,
            params
        });
        if (response.status === 200) {
            const body = JSON.parse(response.body!) as T & DeezerError;
            if (!body.error) {
                return body;
            }
            if (body.error.code === NOT_FOUND) {
                return false;
            }
            log.warning(`Deezer request failed: ${url}: ${body.error.message}`);
            return null;
        }
        log.warning(`Deezer request failed with status ${response.status}: ${url}`);
    } catch (e) {
        log.error(`Deezer request failed: ${url}: ${(e as Error).message}`);
    }
    return null;
};

export const deezer: SongService = {
    name: 'Deezer',
    extension: 'deezer',
    previewTtl: 10 * 60, // the signed preview URLs expire after about 15 minutes
    variant: () => '',
    getSong,
    searchSongs,
    missing: {
        displayName: 'Song not on Deezer',
        description: 'Pick another song.'
    }
};
