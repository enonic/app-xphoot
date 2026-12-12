// Compiles the stylesheets: src/main/resources/assets/css/*.less to build/compiled/assets/css/*.css.
// Files starting with _ are only imported by the others.
import fs from 'node:fs';
import path from 'node:path';
import less from 'less';

const SOURCE = 'src/main/resources/assets/css';
const TARGET = 'build/compiled/assets/css';

fs.mkdirSync(TARGET, {recursive: true});
for (const name of fs.readdirSync(SOURCE).filter((file) => file.endsWith('.less') && !file.startsWith('_'))) {
    const file = path.join(SOURCE, name);
    // strictUnits: a calculation with mixed units is an error rather than a guess
    const {css} = await less.render(fs.readFileSync(file, 'utf8'), {filename: file, strictUnits: true});
    fs.writeFileSync(path.join(TARGET, name.replace(/\.less$/, '.css')), css);
}
