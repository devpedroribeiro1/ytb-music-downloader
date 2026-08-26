/**
 * Gera os PNGs do ícone da extensão sem dependência nenhuma.
 * Uso: node tools/make-icons.js
 */
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'icons');
const SIZES = [16, 32, 48, 128];
const SS = 4; // supersampling por eixo, para as bordas saírem suaves

// --- codificador PNG mínimo (IHDR + IDAT + IEND, RGBA 8 bits) ----------
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type RGBA
  // 10-12: compressão/filtro/entrelaçamento padrão (zeros)

  // cada scanline precisa do byte de filtro na frente
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- desenho (coordenadas normalizadas 0..1) ---------------------------
const GREEN_TOP = [35, 134, 54];    // Primer success emphasis (dark)
const GREEN_BOTTOM = [26, 127, 55]; // Primer success fg
const WHITE = [255, 255, 255];

function inRoundedRect(x, y, r) {
  const inset = 0.045;
  const min = inset;
  const max = 1 - inset;
  if (x < min || x > max || y < min || y > max) return false;

  const cx = Math.min(Math.max(x, min + r), max - r);
  const cy = Math.min(Math.max(y, min + r), max - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

/** Seta de download: haste + ponta triangular + bandeja embaixo. */
function inArrow(x, y) {
  const stem = x >= 0.435 && x <= 0.565 && y >= 0.20 && y <= 0.50;

  let head = false;
  if (y >= 0.47 && y <= 0.70) {
    const t = (y - 0.47) / (0.70 - 0.47); // 0 na base larga, 1 na ponta
    const half = 0.20 * (1 - t);
    head = Math.abs(x - 0.5) <= half;
  }

  const tray = x >= 0.26 && x <= 0.74 && y >= 0.755 && y <= 0.825;
  return stem || head || tray;
}

function render(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = 0.22;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let bgHits = 0;
      let fgHits = 0;

      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;

          if (!inRoundedRect(x, y, radius)) continue;
          bgHits++;
          if (inArrow(x, y)) fgHits++;
        }
      }

      const samples = SS * SS;
      const alpha = bgHits / samples;
      const i = (py * size + px) * 4;

      if (alpha === 0) continue; // fora do quadrado: transparente

      // gradiente vertical sutil no fundo verde
      const t = py / (size - 1);
      const bg = GREEN_TOP.map((c, k) => Math.round(c + (GREEN_BOTTOM[k] - c) * t));

      // mistura a seta branca sobre o verde
      const fgRatio = bgHits ? fgHits / bgHits : 0;
      const color = bg.map((c, k) => Math.round(c + (WHITE[k] - c) * fgRatio));

      rgba[i] = color[0];
      rgba[i + 1] = color[1];
      rgba[i + 2] = color[2];
      rgba[i + 3] = Math.round(alpha * 255);
    }
  }

  return encodePng(size, size, rgba);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const file = path.join(OUT_DIR, `icon-${size}.png`);
  fs.writeFileSync(file, render(size));
  console.log(`✓ ${path.relative(process.cwd(), file)} (${fs.statSync(file).size} bytes)`);
}
