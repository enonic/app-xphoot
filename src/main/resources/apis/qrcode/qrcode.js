var urls = require('/lib/xphoot/urls');

var PIN_PATTERN = /^\d{5}$/;

/**
 * Returns a PNG QR code linking to the player page for the given game pin.
 */
exports.get = function (req) {
    var pin = req.params.pin;
    if (!pin || !PIN_PATTERN.test(pin)) {
        return {
            status: 400
        };
    }

    var size = parseInt(req.params.size, 10);
    if (!(size >= 100 && size <= 1000)) {
        size = 400;
    }

    return {
        contentType: 'image/png',
        headers: {
            'Cache-Control': 'private, max-age=3600'
        },
        body: generateQrCode(urls.getPlayerUrl(pin), size)
    };
};

/**
 * Same as lib-qrcode's generateQrCode(), but calls the bean's setters explicitly:
 * the library assigns bean properties (bean.text = ...), which GraalJS does not support.
 */
function generateQrCode(text, size) {
    var bean = __.newBean('com.enonic.lib.qrcode.QRCodeHandler');
    bean.setText(String(text));
    bean.setSize(size);
    return bean.generateQrCode();
}
