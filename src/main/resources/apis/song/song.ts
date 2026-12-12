import type {Request, Response} from '@enonic-types/core';
import {newCache} from '/lib/cache';
import {getSiteConfig} from '/lib/xphoot/site';
import {error, NO_CACHE} from '/lib/xphoot/http';
import {SERVICES, type SongField, type SongService} from '/lib/xphoot/songs';

// Preview URLs ('' for songs without a preview), so replayed quizzes do not ask the services again.
// One cache per service, since their URLs stay valid for different times.
const previews = new Map(Object.values(SERVICES).map((service) => [service, newCache({
    size: 1000,
    expire: service.previewTtl
})]));
const FAILED = '\u0000';

/**
 * The 30 second preview URL of a song, for questions with a song: an Apple Music song (songId) or a
 * Deezer song (deezerId). Responds with {url: null} when the song has no preview.
 */
export const GET = (req: Request): Response => {
    const params = req.params as Partial<Record<SongField, string>>; // read as one value
    const field = (Object.keys(SERVICES) as SongField[]).find((name) => params[name]);
    if (!field) {
        return error(400);
    }
    const url = previewUrl(SERVICES[field], String(params[field]).substring(0, 100));

    return {
        contentType: 'application/json',
        headers: NO_CACHE,
        body: {url}
    };
};

const previewUrl = (service: SongService, id: string) => {
    const siteConfig = getSiteConfig();
    const cache = previews.get(service)!;
    const key = `${service.variant(siteConfig)}:${id}`;
    const url = cache.get<string>(key, () => {
        const song = service.getSong(siteConfig, id);
        return song === null ? FAILED : (song && song.previewUrl) || '';
    });
    if (url === FAILED) {
        cache.remove(key); // the request failed: ask again next time
    }
    return url && url !== FAILED ? url : null;
};
