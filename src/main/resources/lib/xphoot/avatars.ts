// Players' photos, kept in a lib-grid shared map apart from the game: a game record is copied on every
// change, a photo never changes. A photo comes from the player's phone, which made it a small square
// JPEG (see the player page), as a data URL; it is checked here and shown only as an image.

import {getMap} from '/lib/xp/grid';

// pin/nick -> data URL; the pin is five digits, so the key is unambiguous
const avatars = getMap<Record<string, string>>(`${app.name}.avatars`);

// As long as a game can sit idle (see games.ts)
const TTL_SECONDS = 6 * 60 * 60;

// The phone makes them about 10 kB; well below what a websocket message may be (64 kB)
export const MAX_AVATAR_LENGTH = 32 * 1024;

// A JPEG: its data starts with the bytes FF D8 FF, which is /9j/ in base64
const JPEG_DATA_URL = /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/;

/** A photo as the player sent it: a JPEG data URL that is not too big, or null. */
export const toAvatar = (value: unknown) => (typeof value === 'string' && value.length <= MAX_AVATAR_LENGTH && JPEG_DATA_URL.test(value)
    ? value
    : null);

const avatarKey = (pin: string, nick: string) => `${pin}/${nick}`;

export const setAvatar = (pin: string, nick: string, avatar: string) =>
    avatars.set({key: avatarKey(pin, nick), value: avatar, ttlSeconds: TTL_SECONDS});

export const removeAvatar = (pin: string, nick: string) => avatars.delete(avatarKey(pin, nick));

/** The photos of the given players, as [nick, data URL], for those who have one. */
export const getAvatars = (pin: string, nicks: string[]) => nicks
    .map((nick) => [nick, avatars.get(avatarKey(pin, nick))] as const)
    .filter((entry): entry is readonly [string, string] => !!entry[1]);
