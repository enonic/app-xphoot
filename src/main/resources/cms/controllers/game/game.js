const portalLib = require('/lib/xp/portal');
const host = require('/cms/controllers/host/host.js');

/**
 * A game's page, e.g. its preview in Content Studio: the host screen with this game picked, so it
 * can be tried out right away, also before it is published.
 */
exports.get = (req) => host.render(portalLib.getContent()?._id, req);
