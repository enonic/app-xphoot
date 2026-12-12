var portalLib = require('/lib/xp/portal');
var contentLib = require('/lib/xp/content');
var urls = require('/lib/xphoot/urls');

exports.get = function (req) {
    var isMaster = req.params.r === 'master';
    var data = {
        wsUrl: urls.apiUrl('game-hub', {type: 'websocket'})
    };
    if (isMaster) {
        data.saveGameUrl = urls.apiUrl('save-game');
        data.games = getGames();
        data.mediaServiceUrl = urls.apiUrl('media');
        data.trackUrl = urls.apiUrl('spotify-track');
        data.qrCodeUrl = urls.apiUrl('qrcode');
    }

    return {
        contentType: 'application/javascript',
        body: "var xphoot_data = " + JSON.stringify(data, null, 2) + ";"
    }
};

function getGames() {
    var result = contentLib.query({
        start: 0,
        count: 1000,
        sort: "modifiedTime DESC",
        contentTypes: [
            app.name + ":game"
        ]
    });

//    log.info('Games: %s', JSON.stringify(result, null, 4));

    var games = [], i, game, results = result.hits, res;
    for (i = 0; i < results.length; i++) {
        res = results[i];
        game = {};
        game.id = res._id;
        game.name = res.displayName;
        game.questions = res.data.questions.length;
        game.musicUrl = res.data.soundtrack ? portalLib.attachmentUrl({id: res.data.soundtrack}) : '';
        games.push(game);
    }

    return games;
}