import type {Request, Response} from '@enonic-types/core';
import {generateQrCode} from '/lib/qrcode';
import {getPlayerUrl, getRemoteUrl} from '/lib/xphoot/urls';
import {error, NO_CACHE} from '/lib/xphoot/http';

const PIN_PATTERN = /^\d{5}$/;
/**
 * Returns a PNG QR code linking to the player page for the given game pin, or with remote=true, to
 * the game's remote control.
 */
export const GET = (req: Request): Response => {
    const {pin, remote} = req.params as {pin?: string; remote?: string}; // one value: a repeated parameter fails the pattern anyway
    if (!pin || !PIN_PATTERN.test(pin)) {
        return error(400);
    }

    const requested = parseInt(String(req.params.size), 10);
    const size = requested >= 100 && requested <= 1000 ? requested : 400;

    return {
        contentType: 'image/png',
        headers: NO_CACHE,
        body: generateQrCode({
            text: remote === 'true' ? getRemoteUrl(pin) : getPlayerUrl(pin),
            size
        })
    };
};
