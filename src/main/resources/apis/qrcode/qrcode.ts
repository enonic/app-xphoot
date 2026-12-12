import type {Request, Response} from '@enonic-types/core';
import {generateQrCode} from '/lib/qrcode';
import {getPlayerUrl} from '/lib/xphoot/urls';
import {error, NO_CACHE} from '/lib/xphoot/http';

const PIN_PATTERN = /^\d{5}$/;

/**
 * Returns a PNG QR code linking to the player page for the given game pin.
 */
export const get = (req: Request): Response => {
    const {pin} = req.params as {pin?: string}; // one value: a repeated parameter fails the pattern anyway
    if (!pin || !PIN_PATTERN.test(pin)) {
        return error(400);
    }

    const requested = parseInt(String(req.params.size), 10);
    const size = requested >= 100 && requested <= 1000 ? requested : 400;

    return {
        contentType: 'image/png',
        headers: NO_CACHE,
        body: generateQrCode({
            text: getPlayerUrl(pin),
            size
        })
    };
};
