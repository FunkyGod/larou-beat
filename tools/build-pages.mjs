import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist', 'pages');
const src = path.join(root, 'v2', 'dist', 'index.html');
if (!fs.existsSync(src)) throw new Error('缺少 v2/dist/index.html，请先运行 python v2/build.py');
fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(src, path.join(outDir, 'index.html'));
console.log('Pages dist ready:', path.join(outDir, 'index.html'));
