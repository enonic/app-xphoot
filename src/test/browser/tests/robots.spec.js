// No page of the app is for search engines: every page template, and the offline page, says so
const fs = require('node:fs');
const path = require('node:path');
const {test, expect} = require('@playwright/test');

const resources = path.join(__dirname, '../../../main/resources');
const ROBOTS = /<meta name="robots" content="noindex, nofollow"\/?>/;

const templates = (dir) => fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? templates(file) : entry.name.endsWith('.html') ? [file] : [];
});

test('every page asks search engines to stay away', () => {
    const pages = [...templates(path.join(resources, 'cms')), path.join(resources, 'assets/js/xphoot-sw.ts')];
    expect(pages.length).toBeGreaterThanOrEqual(5);
    for (const page of pages) {
        expect(fs.readFileSync(page, 'utf8'), path.relative(resources, page)).toMatch(ROBOTS);
    }
});
