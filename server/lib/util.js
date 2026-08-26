import fs from 'node:fs';
import path from 'node:path';

/** Caracteres proibidos em nomes de arquivo no Windows/macOS/Linux. */
const ILLEGAL = /[\\/:*?"<>|\x00-\x1f]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * Converte o título da música num nome de arquivo seguro.
 * "Nome da Música" -> "Nome da Música.mp3"
 */
export function safeFileName(title, ext = '.mp3') {
  let name = String(title || 'Sem título')
    .replace(ILLEGAL, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();

  if (!name || RESERVED.test(name)) name = `_${name || 'Sem título'}`;
  if (name.length > 150) name = name.slice(0, 150).trim();

  return name + ext;
}

/** Se "Música.mp3" já existir, devolve "Música (2).mp3", "Música (3).mp3"... */
export function uniqueFileName(folder, fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  let candidate = fileName;
  let n = 2;
  while (fs.existsSync(path.join(folder, candidate))) {
    candidate = `${base} (${n})${ext}`;
    n += 1;
  }
  return candidate;
}

/** Remove sufixos que o YouTube Music costuma colar no título. */
export function cleanTitle(title) {
  return String(title || '')
    .replace(/\s*[\(\[](official\s*)?(music\s*)?(video|audio|lyric[s]?|visualizer|hd|hq|4k)[\)\]]\s*/gi, ' ')
    .replace(/\s*-\s*topic\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function bytes(n) {
  if (!Number.isFinite(n)) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function isVideoId(id) {
  return typeof id === 'string' && /^[\w-]{11}$/.test(id);
}

/** Confere se dá para escrever na pasta (e se ela existe mesmo). */
export function assertWritableDir(dir) {
  const stat = fs.statSync(dir);
  if (!stat.isDirectory()) throw new Error('O caminho não é uma pasta.');
  fs.accessSync(dir, fs.constants.W_OK);
  return path.resolve(dir);
}
