const contentLib = require('/lib/xp/content');
const portalLib = require('/lib/xp/portal');
const http = require('/lib/xphoot/http');

// Image heights come in steps, so screens of about the same size share the scaled images
const HEIGHT_STEP = 200;
const MAX_HEIGHT = 4000;

/**
 * URL of a question's image (imageId) or audio file (audioId).
 * For an image, height is the height in device pixels it is shown at: the image is scaled to that,
 * rounded up to a step, but never above its own size. Without a height the image comes as it is.
 */
exports.get = (req) => {
    const {imageId, audioId, height} = req.params;
    let url;
    if (imageId) {
        url = portalLib.imageUrl({id: imageId, scale: imageScale(imageId, height)});
    } else if (audioId) {
        url = portalLib.attachmentUrl({id: audioId});
    } else {
        return http.error(400);
    }

    return {
        contentType: 'application/json',
        headers: http.NO_CACHE,
        body: {url}
    };
};

const imageScale = (imageId, height) => {
    const requested = parseInt(height, 10);
    if (!(requested > 0)) {
        return 'full';
    }
    const stepped = Math.min(Math.ceil(requested / HEIGHT_STEP) * HEIGHT_STEP, MAX_HEIGHT);
    const original = originalSize(imageId);
    return original && stepped >= original ? 'full' : `height(${stepped})`;
};

/**
 * The longer side of the uploaded image, as an upper bound of its height: the image may be rotated
 * by its orientation. Null when unknown.
 */
const originalSize = (imageId) => {
    const info = contentLib.get({key: imageId})?.x?.media?.imageInfo;
    const size = Math.max(Number(info?.imageHeight) || 0, Number(info?.imageWidth) || 0);
    return size || null;
};
