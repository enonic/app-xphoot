var qrCodeLib = require('/lib/qrcode');
var urls = require('/lib/xphoot/urls');
var http = require('/lib/xphoot/http');

var PIN_PATTERN = /^\d{5}$/;

/**
 * Returns a PNG QR code linking to the player page for the given game pin.
 */
exports.get = function (req) {
    var pin = req.params.pin;
    if (!pin || !PIN_PATTERN.test(pin)) {
        return http.error(400);
    }

    var size = parseInt(req.params.size, 10);
    if (!(size >= 100 && size <= 1000)) {
        size = 400;
    }

    return {
        contentType: 'image/png',
        headers: http.NO_CACHE,
        body: qrCodeLib.generateQrCode({
            text: urls.getPlayerUrl(pin),
            size: size
        })
    };
};

