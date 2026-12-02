import {readFile, readdir, mkdir, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');
const mime = {html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', webp: 'image/webp'};
const assets = {};
for (const name of (await readdir(dist)).sort()) {
  const type = mime[name.split('.').pop()];
  if (type) assets[name] = {type, data: (await readFile(resolve(dist, name))).toString('base64')};
}
const catalog = JSON.parse(await readFile(resolve(dist, 'catalog.json'), 'utf8'));
const source = (await readFile(resolve(root, 'hosted/worker.mjs'), 'utf8')) + '\n' + (await readFile(resolve(root, 'hosted/features.mjs'), 'utf8'));
await mkdir(resolve(dist, 'server'), {recursive: true});
await writeFile(resolve(dist, 'server/index.js'),
  'const assets = ' + JSON.stringify(assets) + ';\nconst snapshot = ' + JSON.stringify(catalog) + ';\n' + source);
