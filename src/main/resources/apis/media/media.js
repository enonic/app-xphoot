var portalLib = require('/lib/xp/portal');
var http = require('/lib/xphoot/http');

/**
 * URL of a question's image (imageId) or audio file (audioId).
 */
exports.get = function (req) {
    var imageId = req.params.imageId;
    var audioId = req.params.audioId;
    var url;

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
        body: {
            url: url
        }
    };
};
