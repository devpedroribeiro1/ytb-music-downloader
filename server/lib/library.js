import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { safeFileName } from './util.js';

const INDEX_FILE = '.ytbmd-index.json';
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.opus', '.webm', '.flac', '.wav']);

/**
 * O índice mora dentro da própria pasta da biblioteca, então mover a pasta
 * (ou apontar a extensão para outra) não perde o vínculo videoId -> arquivo.
 */
function indexPath(folder) {
  return path.join(folder, INDEX_FILE);
}

export async function readIndex(folder) {
  try {
    const raw = await fsp.readFile(indexPath(folder), 'utf8');
    const data = JSON.parse(raw);
    if (data && typeof data === 'object' && data.tracks) return data;
  } catch {
    // índice ausente ou corrompido: reconstruímos a partir dos arquivos
  }
  return { version: 1, tracks: {} };
}

export async function writeIndex(folder, index) {
  const tmp = `${indexPath(folder)}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(index, null, 2), 'utf8');
  await fsp.rename(tmp, indexPath(folder));
}

/**
 * Lista a pasta e cruza com o índice. Arquivos colocados na mão pelo usuário
 * aparecem na lista mesmo sem videoId; entradas do índice cujo arquivo sumiu
 * são descartadas.
 */
export async function listLibrary(folder) {
  if (!folder) return { folder: null, count: 0, tracks: [] };

  const index = await readIndex(folder);
  const byFile = new Map();
  for (const [videoId, entry] of Object.entries(index.tracks)) {
    if (entry && entry.file) byFile.set(entry.file, { videoId, ...entry });
  }

  let names = [];
  try {
    names = await fsp.readdir(folder);
  } catch {
    return { folder, count: 0, tracks: [], missing: true };
  }

  const tracks = [];
  let dirty = false;
  const seen = new Set();

  for (const name of names) {
    if (name.startsWith('.')) continue;
    if (!AUDIO_EXT.has(path.extname(name).toLowerCase())) continue;

    let stat;
    try {
      stat = await fsp.stat(path.join(folder, name));
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    const entry = byFile.get(name);
    if (entry) seen.add(entry.videoId);

    tracks.push({
      file: name,
      title: entry?.title || path.basename(name, path.extname(name)),
      artist: entry?.artist || null,
      videoId: entry?.videoId || null,
      size: stat.size,
      mtime: stat.mtimeMs,
      downloadedAt: entry?.downloadedAt || stat.mtimeMs,
    });
  }

  // Limpa do índice o que não existe mais no disco.
  for (const videoId of Object.keys(index.tracks)) {
    if (!seen.has(videoId)) {
      delete index.tracks[videoId];
      dirty = true;
    }
  }
  if (dirty) await writeIndex(folder, index).catch(() => {});

  tracks.sort((a, b) => b.downloadedAt - a.downloadedAt);
  return { folder, count: tracks.length, tracks };
}

export async function addToIndex(folder, { videoId, file, title, artist }) {
  const index = await readIndex(folder);
  index.tracks[videoId] = { file, title, artist: artist || null, downloadedAt: Date.now() };
  await writeIndex(folder, index);
}

/**
 * Uma música conta como baixada se o índice tem o videoId E o arquivo existe.
 * Como fallback (biblioteca importada, índice apagado) casamos pelo nome que
 * aquele título geraria — é o mesmo critério usado na hora de salvar.
 */
export async function findTrack(folder, { videoId, title }) {
  if (!folder) return null;

  const index = await readIndex(folder);
  const entry = videoId ? index.tracks[videoId] : null;
  if (entry?.file && fs.existsSync(path.join(folder, entry.file))) {
    return { videoId, file: entry.file, title: entry.title, artist: entry.artist, matchedBy: 'index' };
  }

  if (title) {
    const guess = safeFileName(title);
    if (fs.existsSync(path.join(folder, guess))) {
      return { videoId: videoId || null, file: guess, title, artist: null, matchedBy: 'filename' };
    }
  }

  return null;
}

export async function removeTrack(folder, { videoId, file }) {
  const index = await readIndex(folder);
  let target = file;

  if (!target && videoId && index.tracks[videoId]) target = index.tracks[videoId].file;
  if (!target) throw new Error('Música não encontrada na biblioteca.');

  // Nunca deixa escapar da pasta configurada.
  const full = path.join(folder, path.basename(target));
  if (path.dirname(full) !== path.resolve(folder)) throw new Error('Caminho inválido.');

  await fsp.rm(full, { force: true });

  for (const [id, entry] of Object.entries(index.tracks)) {
    if (entry.file === path.basename(target)) delete index.tracks[id];
  }
  await writeIndex(folder, index);

  return { file: path.basename(target) };
}
