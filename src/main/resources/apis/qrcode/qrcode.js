const qrCodeLib = require('/lib/qrcode');
const urls = require('/lib/xphoot/urls');
const http = require('/lib/xphoot/http');

const PIN_PATTERN = /^\d{5}$/;

/**
 * Returns a PNG QR code linking to the player page for the given game pin.
 */
exports.get = (req) => {
    const {pin} = req.params;
    if (!pin || !PIN_PATTERN.test(pin)) {
        return http.error(400);
    }

    const requested = parseInt(req.params.size, 10);
    const size = requested >= 100 && requested <= 1000 ? requested : 400;

    return {
        contentType: 'image/png',
        headers: http.NO_CACHE,
        body: qrCodeLib.generateQrCode({
            text: urls.getPlayerUrl(pin),
            size
        })
    };
};
