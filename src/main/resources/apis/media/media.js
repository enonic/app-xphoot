const portalLib = require('/lib/xp/portal');
const http = require('/lib/xphoot/http');

/**
 * URL of a question's image (imageId) or audio file (audioId).
 */
exports.get = (req) => {
    const {imageId, audioId} = req.params;
    let url;
    if (imageId) {
        url = portalLib.imageUrl({id: imageId, scale: 'width(1024)'});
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
