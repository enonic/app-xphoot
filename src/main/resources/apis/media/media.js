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
    const id = imageId || audioId;
    const content = id && String(id).length <= 100 ? contentLib.get({key: String(id)}) : null;
    // only the kind of media asked for: the API is open to everyone
    if (!content || content.type !== (imageId ? 'media:image' : 'media:audio')) {
        return http.error(imageId || audioId ? 404 : 400);
    }
    const url = imageId
        ? portalLib.imageUrl({id: content._id, scale: imageScale(content, height)})
        : portalLib.attachmentUrl({id: content._id});

    return {
        contentType: 'application/json',
        headers: http.NO_CACHE,
        body: {url}
    };
};

const imageScale = (image, height) => {
    const requested = parseInt(height, 10);
    if (!(requested > 0)) {
        return 'full';
    }
    const stepped = Math.min(Math.ceil(requested / HEIGHT_STEP) * HEIGHT_STEP, MAX_HEIGHT);
    const original = originalSize(image);
    return original && stepped >= original ? 'full' : `height(${stepped})`;
};

/**
 * The longer side of the uploaded image, as an upper bound of its height: the image may be rotated
 * by its orientation. Null when unknown.
 */
const originalSize = (image) => {
    const info = image.x?.media?.imageInfo;
    const size = Math.max(Number(info?.imageHeight) || 0, Number(info?.imageWidth) || 0);
    return size || null;
};
