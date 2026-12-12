// Readies the compiled assets for the browser: minifies build/compiled/assets/**/*.{js,css}, then writes a
// Brotli (.br) and a gzip (.gz) copy of each script, stylesheet and SVG beside it. lib-asset serves the
// copy the browser accepts (staticCompress), so nothing is compressed on the fly.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {transform} from 'esbuild';

const COMPILED = 'build/compiled/assets';
const SOURCE = 'src/main/resources/assets';
const COMPRESSED = new Set(['.js', '.css', '.svg']);

const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, {recursive: true}) : [])
    .map((name) => path.join(dir, name))
    .filter((file) => fs.statSync(file).isFile());

// Minify. Each script stays a file of its own, so the pages' imports and the service worker work as before;
// no target, so nothing newer is rewritten into older syntax.
for (const file of files(COMPILED)) {
    const loader = path.extname(file).slice(1);
    if (loader === 'js' || loader === 'css') {
        const {code} = await transform(fs.readFileSync(file, 'utf8'), {loader, minify: true, legalComments: 'none'});
        fs.writeFileSync(file, code);
    }
}

// Compress: the compiled scripts and stylesheets, and the SVGs, which go into the app from the sources,
// so their copies are written to the same place under build/compiled.
const compress = (file, target) => {
    const data = fs.readFileSync(file);
    const copies = {
        br: zlib.brotliCompressSync(data, {
            params: {
                [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
                [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
                [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length
            }
        }),
        gz: zlib.gzipSync(data, {level: zlib.constants.Z_BEST_COMPRESSION})
    };
    fs.mkdirSync(path.dirname(target), {recursive: true});
    for (const [extension, copy] of Object.entries(copies)) {
        // a copy no smaller than the file is no use
        if (copy.length < data.length) {
            fs.writeFileSync(`${target}.${extension}`, copy);
        }
    }
};

for (const file of files(COMPILED).filter((name) => COMPRESSED.has(path.extname(name)))) {
    compress(file, file);
}
for (const file of files(SOURCE).filter((name) => path.extname(name) === '.svg')) {
    compress(file, path.join(COMPILED, path.relative(SOURCE, file)));
}
