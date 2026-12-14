// The music services that questions can play a 30 second song preview from. Each has a song selector
// in Content Studio (admin/extensions) and looks the preview up when the question is played (apis/song).

import type {SiteConfig} from '/lib/xphoot/site';
import {apple} from '/lib/xphoot/apple';
import {deezer} from '/lib/xphoot/deezer';

/** A song as the selectors and the song API use it, whatever service it comes from. */
export interface Song {
    id: string;
    title: string;
    artist?: string;
    album?: string;
    previewUrl?: string;
    artworkUrl?: string;
}

/**
 * One page of the service's search results: the songs on it with a preview, where the next page starts,
 * and whether there may be more. Start and next count all the service's results, also those left out.
 */
export interface SongPage {
    songs: Song[];
    next: number;
    more: boolean;
}

export interface SongService {
    /** The service's name, as editors know it. */
    name: string;
    /** The admin extension (song selector) of the service, also the name of its icon. */
    extension: string;
    /** How long a preview URL may be reused, in seconds. */
    previewTtl: number;
    /** Part of the cache keys: what makes the same id a different song, e.g. the store country. */
    variant(siteConfig: SiteConfig | null): string;
    /** A song by id; false when the service does not have it, null when the request fails. */
    getSong(siteConfig: SiteConfig | null, id: string): Song | false | null;
    /** A page of songs with a preview matching a text, from start, of at most count results; null when the request fails. */
    searchSongs(siteConfig: SiteConfig | null, text: string, start: number, count: number): SongPage | null;
    /** What a selected song that the service does not have is shown as. */
    missing: {displayName: string; description: string};
}

/** The services by the name of their question field. */
export const SERVICES = {
    songId: apple,
    deezerId: deezer
} as const satisfies Record<string, SongService>;

export type SongField = keyof typeof SERVICES;
