/**
 * Release check: a real Persian OCR with the package's own node_modules (run from the package's
 * server folder by build-release.sh after it prunes files). It proves sharp and tesseract.js still load
 * every file they need, so a pruned file shows here and never on a clinic's server.
 * Never writes anything; exits 1 when OCR fails or reads nothing.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const sharp = require('sharp');
const { createWorker } = require('tesseract.js');

const dataDir = path.dirname(require.resolve('@tesseract.js-data/fas/package.json'));
const langPath = path.join(dataDir, fs.readdirSync(dataDir).find((d) => fs.statSync(path.join(dataDir, d)).isDirectory()));
const image = await sharp({ text: { text: 'سلام ۱۲۳', dpi: 300 } }).flatten({ background: '#fff' }).png().toBuffer();
const worker = await createWorker('fas', 1, { langPath, gzip: true, cacheMethod: 'none' });
const text = (await worker.recognize(image)).data.text.trim();
await worker.terminate();
if (!text) {
    console.error('check-ocr: OCR read nothing');
    process.exit(1);
}
console.log(`check-ocr: ok (${text})`);
