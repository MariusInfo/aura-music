import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const OUT_DIR = path.resolve(process.argv[2] || 'assets/icons');
const OPTIONAL_RASTER_SOURCE = path.resolve('noxtrix-source.png');

// 1. App Icon oficial NOXTRIX (Pure Symbol, fara text, pentru Desktop / Taskbar / Installer / Favicon)
const NOXTRIX_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bgBase" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1E2333"/>
      <stop offset="45%" stop-color="#0B0D14"/>
      <stop offset="100%" stop-color="#05060A"/>
    </linearGradient>

    <linearGradient id="metalSheen" x1="0%" y1="100%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>
      <stop offset="44%" stop-color="#FFFFFF" stop-opacity="0.02"/>
      <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.09"/>
      <stop offset="56%" stop-color="#FFFFFF" stop-opacity="0.02"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>

    <linearGradient id="borderMetal" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#64748B" stop-opacity="0.8"/>
      <stop offset="50%" stop-color="#1E2433" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#FF7B00" stop-opacity="0.45"/>
    </linearGradient>

    <radialGradient id="centerGlow" cx="50%" cy="50%" r="48%">
      <stop offset="0%" stop-color="#FF7B00" stop-opacity="0.42"/>
      <stop offset="55%" stop-color="#FF5500" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#0B0D14" stop-opacity="0"/>
    </radialGradient>

    <linearGradient id="fireGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFD166"/>
      <stop offset="32%" stop-color="#FFAA00"/>
      <stop offset="68%" stop-color="#FF7B00"/>
      <stop offset="100%" stop-color="#FF4500"/>
    </linearGradient>

    <linearGradient id="waveGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFAA00"/>
      <stop offset="50%" stop-color="#FF7B00"/>
      <stop offset="100%" stop-color="#FF5500"/>
    </linearGradient>

    <filter id="neonGlow" x="-25%" y="-25%" width="150%" height="150%">
      <feGaussianBlur stdDeviation="7" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>

  <rect x="16" y="16" width="480" height="480" rx="110" fill="url(#bgBase)"/>
  <rect x="16" y="16" width="480" height="480" rx="110" fill="url(#metalSheen)"/>
  <rect x="16" y="16" width="480" height="480" rx="110" fill="url(#centerGlow)"/>
  <rect x="18" y="18" width="476" height="476" rx="108" fill="none" stroke="url(#borderMetal)" stroke-width="4"/>

  <g fill="url(#waveGrad)" filter="url(#neonGlow)" opacity="0.95">
    <rect x="252" y="84" width="8" height="344" rx="4"/>
    <rect x="232" y="110" width="8" height="292" rx="4"/>
    <rect x="272" y="110" width="8" height="292" rx="4"/>
    <rect x="212" y="138" width="8" height="236" rx="4"/>
    <rect x="292" y="138" width="8" height="236" rx="4"/>
    <rect x="192" y="162" width="8" height="188" rx="4"/>
    <rect x="312" y="162" width="8" height="188" rx="4"/>
    <rect x="172" y="178" width="8" height="156" rx="4"/>
    <rect x="332" y="178" width="8" height="156" rx="4"/>
    <rect x="152" y="192" width="8" height="128" rx="4"/>
    <rect x="352" y="192" width="8" height="128" rx="4"/>
    <rect x="132" y="206" width="8" height="100" rx="4"/>
    <rect x="372" y="206" width="8" height="100" rx="4"/>
    <rect x="112" y="220" width="8" height="72" rx="4"/>
    <rect x="392" y="220" width="8" height="72" rx="4"/>
    <rect x="92" y="234" width="8" height="44" rx="4"/>
    <rect x="412" y="234" width="8" height="44" rx="4"/>
    <rect x="72" y="246" width="8" height="20" rx="4"/>
    <rect x="432" y="246" width="8" height="20" rx="4"/>
  </g>

  <g fill="#0B0D14" stroke="#0B0D14" stroke-width="18" stroke-linejoin="round">
    <path d="M 138 324 L 138 188 L 166 188 L 234 280 L 234 188 L 258 188 L 258 324 L 230 324 L 162 232 L 162 324 Z"/>
    <path d="M 246 188 L 278 188 L 374 324 L 342 324 Z"/>
    <path d="M 246 324 L 342 188 L 374 188 L 278 324 Z"/>
  </g>

  <g filter="url(#neonGlow)">
    <path d="M 138 324 L 138 188 L 166 188 L 234 280 L 234 188 L 258 188 L 258 324 L 230 324 L 162 232 L 162 324 Z"
          fill="url(#fireGrad)" stroke="#FFD580" stroke-width="2" stroke-linejoin="miter"/>
    <path d="M 246 188 L 278 188 L 374 324 L 342 324 Z M 246 324 L 342 188 L 374 188 L 278 324 Z"
          fill="none" stroke="#0B0D14" stroke-width="8" stroke-linejoin="miter"/>
    <path d="M 246 188 L 278 188 L 374 324 L 342 324 Z"
          fill="url(#fireGrad)" stroke="#FFD580" stroke-width="2" stroke-linejoin="miter"/>
    <path d="M 246 324 L 342 188 L 374 188 L 278 324 Z"
          fill="url(#fireGrad)" stroke="#FFD580" stroke-width="2" stroke-linejoin="miter"/>
  </g>
</svg>
`;

// 2. Simbol transparent NOXTRIX (fara fundal, pentru Sidebar, Titlebar si Splash Screen)
const NOXTRIX_MARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="56 68 400 376" width="400" height="376">
  <defs>
    <linearGradient id="fireGradMark" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFD166"/>
      <stop offset="32%" stop-color="#FFAA00"/>
      <stop offset="68%" stop-color="#FF7B00"/>
      <stop offset="100%" stop-color="#FF4500"/>
    </linearGradient>

    <linearGradient id="waveGradMark" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFAA00"/>
      <stop offset="50%" stop-color="#FF7B00"/>
      <stop offset="100%" stop-color="#FF5500"/>
    </linearGradient>

    <filter id="neonGlowMark" x="-25%" y="-25%" width="150%" height="150%">
      <feGaussianBlur stdDeviation="6" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>

  <g fill="url(#waveGradMark)" filter="url(#neonGlowMark)" opacity="0.95">
    <rect x="252" y="84" width="8" height="344" rx="4"/>
    <rect x="232" y="110" width="8" height="292" rx="4"/>
    <rect x="272" y="110" width="8" height="292" rx="4"/>
    <rect x="212" y="138" width="8" height="236" rx="4"/>
    <rect x="292" y="138" width="8" height="236" rx="4"/>
    <rect x="192" y="162" width="8" height="188" rx="4"/>
    <rect x="312" y="162" width="8" height="188" rx="4"/>
    <rect x="172" y="178" width="8" height="156" rx="4"/>
    <rect x="332" y="178" width="8" height="156" rx="4"/>
    <rect x="152" y="192" width="8" height="128" rx="4"/>
    <rect x="352" y="192" width="8" height="128" rx="4"/>
    <rect x="132" y="206" width="8" height="100" rx="4"/>
    <rect x="372" y="206" width="8" height="100" rx="4"/>
    <rect x="112" y="220" width="8" height="72" rx="4"/>
    <rect x="392" y="220" width="8" height="72" rx="4"/>
    <rect x="92" y="234" width="8" height="44" rx="4"/>
    <rect x="412" y="234" width="8" height="44" rx="4"/>
    <rect x="72" y="246" width="8" height="20" rx="4"/>
    <rect x="432" y="246" width="8" height="20" rx="4"/>
  </g>

  <g fill="#0B0D14" stroke="#0B0D14" stroke-width="18" stroke-linejoin="round">
    <path d="M 138 324 L 138 188 L 166 188 L 234 280 L 234 188 L 258 188 L 258 324 L 230 324 L 162 232 L 162 324 Z"/>
    <path d="M 246 188 L 278 188 L 374 324 L 342 324 Z"/>
    <path d="M 246 324 L 342 188 L 374 188 L 278 324 Z"/>
  </g>

  <g filter="url(#neonGlowMark)">
    <path d="M 138 324 L 138 188 L 166 188 L 234 280 L 234 188 L 258 188 L 258 324 L 230 324 L 162 232 L 162 324 Z"
          fill="url(#fireGradMark)" stroke="#FFD580" stroke-width="2" stroke-linejoin="miter"/>
    <path d="M 246 188 L 278 188 L 374 324 L 342 324 Z M 246 324 L 342 188 L 374 188 L 278 324 Z"
          fill="none" stroke="#0B0D14" stroke-width="8" stroke-linejoin="miter"/>
    <path d="M 246 188 L 278 188 L 374 324 L 342 324 Z"
          fill="url(#fireGradMark)" stroke="#FFD580" stroke-width="2" stroke-linejoin="miter"/>
    <path d="M 246 324 L 342 188 L 374 188 L 278 324 Z"
          fill="url(#fireGradMark)" stroke="#FFD580" stroke-width="2" stroke-linejoin="miter"/>
  </g>
</svg>
`;

// Impacheteaza PNG-uri multi-rezolutie intr-un fisier Windows .ICO valid
function buildIcoBuffer(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type: 1 = ICO
  header.writeUInt16LE(entries.length, 4);

  const dirBuffers = [];
  const dataBuffers = [];
  let offset = 6 + 16 * entries.length;

  for (const { size, buffer } of entries) {
    const dir = Buffer.alloc(16);
    dir.writeUInt8(size >= 256 ? 0 : size, 0);
    dir.writeUInt8(size >= 256 ? 0 : size, 1);
    dir.writeUInt8(0, 2); // Color count
    dir.writeUInt8(0, 3); // Reserved
    dir.writeUInt16LE(1, 4); // Color planes
    dir.writeUInt16LE(32, 6); // Bits per pixel
    dir.writeUInt32LE(buffer.length, 8);
    dir.writeUInt32LE(offset, 12);

    dirBuffers.push(dir);
    dataBuffers.push(buffer);
    offset += buffer.length;
  }

  return Buffer.concat([header, ...dirBuffers, ...dataBuffers]);
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });

  const iconSvgPath = path.join(OUT_DIR, 'noxtrix-icon.svg');
  const markSvgPath = path.join(OUT_DIR, 'noxtrix-mark.svg');

  await fs.writeFile(iconSvgPath, NOXTRIX_ICON_SVG, 'utf8');
  await fs.writeFile(markSvgPath, NOXTRIX_MARK_SVG, 'utf8');

  const hasCustomRaster = await fileExists(OPTIONAL_RASTER_SOURCE);
  const sourceInput = hasCustomRaster
    ? await fs.readFile(OPTIONAL_RASTER_SOURCE)
    : Buffer.from(NOXTRIX_ICON_SVG, 'utf8');

  console.log(
    hasCustomRaster
      ? `[NOXTRIX] Sursa raster detectata: ${OPTIONAL_RASTER_SOURCE}`
      : `[NOXTRIX] Generare din vectorul SVG oficial`
  );

  // Dimensiuni standard PNG
  const pngSizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
  const icoSizes = new Set([16, 24, 32, 48, 64, 128, 256]);
  const icoEntries = [];

  for (const size of pngSizes) {
    const pngBuffer = await sharp(sourceInput, { density: 300 })
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9 })
      .toBuffer();

    await fs.writeFile(path.join(OUT_DIR, `icon-${size}x${size}.png`), pngBuffer);

    if (size === 512) {
      await fs.writeFile(path.join(OUT_DIR, 'icon.png'), pngBuffer);
    }
    if (size === 32) {
      await fs.writeFile(path.join(OUT_DIR, 'tray-icon.png'), pngBuffer);
      await fs.writeFile(path.join(OUT_DIR, 'favicon.png'), pngBuffer);
    }
    if (icoSizes.has(size)) {
      icoEntries.push({ size, buffer: pngBuffer });
    }
  }

  // Construieste icon.ico si favicon.ico multi-rezolutie
  const icoBuffer = buildIcoBuffer(icoEntries);
  await fs.writeFile(path.join(OUT_DIR, 'icon.ico'), icoBuffer);
  await fs.writeFile(path.join(OUT_DIR, 'favicon.ico'), icoBuffer);

  // Genereaza si varianta PNG transparenta pentru sidebar/header
  const markPng = await sharp(Buffer.from(NOXTRIX_MARK_SVG, 'utf8'), { density: 300 })
    .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
  await fs.writeFile(path.join(OUT_DIR, 'noxtrix-mark.png'), markPng);

  console.log(`[NOXTRIX] Toate iconitele au fost generate cu succes in: ${OUT_DIR}`);
}

main().catch((err) => {
  console.error('[NOXTRIX] Eroare la generarea iconitelor:', err);
  process.exit(1);
});
