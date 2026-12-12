// The app is called xpHoot wherever people see its name: pages, phrases, the manifest, Content Studio and
// the docs. Lower case xphoot is only for identifiers: the app key, file names, storage keys, URLs.
const {test, expect} = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../..');
const SKIP = new Set(['node_modules', 'build', '.git', '.gradle', 'test-results', 'playwright-report']);
const TEXT = /\.(ts|js|mjs|html|less|yaml|yml|xml|json|properties|md|kts|svg)$/;

const files = (dir) => fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
        return SKIP.has(entry.name) ? [] : files(file);
    }
    return TEXT.test(entry.name) ? [file] : [];
});

test('the app name is spelled xpHoot everywhere', () => {
    const odd = files(ROOT).flatMap((file) => {
        const text = fs.readFileSync(file, 'utf8');
        // any spelling of the name that is neither xpHoot nor an identifier in lower case
        return [...text.matchAll(/\bx\s?p[\s-]?hoot\b/gi)]
            .map(([name]) => name)
            .filter((name) => name !== 'xpHoot' && name !== 'xphoot')
            .map((name) => `${path.relative(ROOT, file)}: ${name}`);
    });
    expect(odd).toEqual([]);
});
