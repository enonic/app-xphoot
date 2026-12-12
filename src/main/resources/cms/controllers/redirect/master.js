var portalLib = require('/lib/xp/portal');

/** The host page used to be at <site>/master: old links, bookmarks and installed-app shortcuts land here. */
exports.get = function () {
    var location = portalLib.pageUrl({path: portalLib.getSite()._path + '/host'});
    return {
        status: 301,
        headers: {
            Location: location,
            'Cache-Control': 'public, max-age=86400'
        }
    };
};
