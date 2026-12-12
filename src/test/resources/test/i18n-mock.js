// Fake lib-i18n for tests: reads the app's real phrase files.
const t = require('/lib/xp/testing');

// lib-i18n: the app's real phrase files, read as properties (the base file, then the language's)
const readPhrases = (file) => {
    const ioLib = require('/lib/xp/io');
    const resource = ioLib.getResource(file);
    if (!resource.exists()) {
        return {};
    }
    return Object.fromEntries(ioLib.readText(resource.getStream()).split('\n')
        .filter((line) => line.trim() && !line.trim().startsWith('#'))
        .map((line) => [line.substring(0, line.indexOf('=')).trim(), line.substring(line.indexOf('=') + 1).trim()]));
};
t.mock('/lib/xp/i18n.js', {
    getPhrases: (locale, bundles) => {
        const lang = [].concat(locale)[0];
        return Object.assign({}, ...[].concat(bundles).map((bundle) => ({
            ...readPhrases(`/${bundle}.properties`),
            ...(lang && lang !== 'en' ? readPhrases(`/${bundle}_${lang}.properties`) : {})
        })));
    }
});

exports.readPhrases = readPhrases;
