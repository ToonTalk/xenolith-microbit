import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MicropythonFsHex } from '@microbit/microbit-fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const firmwareDir = join(__dirname, 'firmware');
const firmwarePath = join(firmwareDir, 'micropython-microbit-v2.hex');
const mainPyPath = join(__dirname, 'main.py');
const outHexPath = join(__dirname, 'xenolith-v2.hex');

const FALLBACK_URLS = [
  'https://github.com/microbit-foundation/micropython-microbit-v2/releases/download/v2.1.2/micropython-microbit-v2.1.2.hex',
  'https://github.com/microbit-foundation/micropython-microbit-v2/releases/download/v2.1.1/micropython-microbit-v2.1.1.hex',
];

async function fetchLatestFirmwareUrl() {
  try {
    const res = await fetch(
      'https://api.github.com/repos/microbit-foundation/micropython-microbit-v2/releases/latest',
      { headers: { 'User-Agent': 'xenolith-microbit-builder' } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const asset = (data.assets || []).find(
      (a) => a.name && a.name.endsWith('.hex') && !a.name.includes('debug')
    );
    return asset ? asset.browser_download_url : null;
  } catch {
    return null;
  }
}

async function ensureFirmware() {
  if (existsSync(firmwarePath)) {
    return readFileSync(firmwarePath, 'utf8');
  }
  mkdirSync(firmwareDir, { recursive: true });
  const urls = [];
  const latest = await fetchLatestFirmwareUrl();
  if (latest) urls.push(latest);
  urls.push(...FALLBACK_URLS);

  for (const url of urls) {
    console.log(`Downloading MicroPython V2 firmware from ${url}...`);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'xenolith-microbit-builder' },
      });
      if (!res.ok) {
        console.warn(`HTTP ${res.status} from ${url}`);
        continue;
      }
      const hex = await res.text();
      if (!hex.startsWith(':')) {
        console.warn(`Invalid Intel HEX from ${url}`);
        continue;
      }
      writeFileSync(firmwarePath, hex, 'utf8');
      console.log(`Cached firmware (${hex.length} bytes) to ${firmwarePath}`);
      return hex;
    } catch (err) {
      console.warn(`Failed ${url}: ${err.message}`);
    }
  }
  throw new Error('Could not download MicroPython V2 firmware hex from any source.');
}

async function main() {
  const fetchOnly = process.argv.includes('--fetch-only');
  const v2Hex = await ensureFirmware();
  if (fetchOnly) {
    console.log('Firmware ready.');
    return;
  }
  if (!existsSync(mainPyPath)) {
    throw new Error(`Missing ${mainPyPath}`);
  }
  const pyCode = readFileSync(mainPyPath, 'utf8');
  const fsHex = new MicropythonFsHex(v2Hex);
  fsHex.write('main.py', pyCode);
  const outHex = fsHex.getIntelHex();
  writeFileSync(outHexPath, outHex, 'utf8');
  console.log(
    `Built ${outHexPath} (${outHex.length} bytes) | FS used ${fsHex.getStorageUsed()}/${fsHex.getStorageSize()} bytes | files: ${fsHex.ls().join(', ')}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
