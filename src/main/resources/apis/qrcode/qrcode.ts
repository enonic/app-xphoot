import type {Request, Response} from '@enonic-types/core';
import {generateQrCode} from '/lib/qrcode';
import {getPlayerUrl, getRemoteUrl} from '/lib/xphoot/urls';
import {error, NO_CACHE} from '/lib/xphoot/http';

const PIN_PATTERN = /^\d{5}$/;
const HOST_KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/**
 * Returns a PNG QR code linking to the player page for the given game pin, or with a host key, to
 * the game's remote control.
 */
export const get = (req: Request): Response => {
    // one value each: a repeated parameter fails the pattern anyway
    const {pin, key} = req.params as {pin?: string; key?: string};
    if (!pin || !PIN_PATTERN.test(pin) || (key !== undefined && !HOST_KEY_PATTERN.test(key))) {
        return error(400);
    }

    const requested = parseInt(String(req.params.size), 10);
    const size = requested >= 100 && requested <= 1000 ? requested : 400;

    return {
        contentType: 'image/png',
        headers: NO_CACHE,
        body: generateQrCode({
            text: key ? getRemoteUrl(pin, key) : getPlayerUrl(pin),
            size
        })
    };
};
