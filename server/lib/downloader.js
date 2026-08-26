import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import ytdlp from 'youtube-dl-exec';
import ffmpegPath from 'ffmpeg-static';
import { safeFileName, uniqueFileName, cleanTitle } from './util.js';
import { addToIndex } from './library.js';
import { QUALITY_PROFILES, DEFAULT_QUALITY } from './config.js';
import { denoPath } from './runtime.js';

/**
 * Extração via youtube-dl-exec: o binário do yt-dlp vem com o pacote npm e é
 * baixado no `npm install`, então não há nada para instalar à mão.
 *
 * Sobre qualidade: o YouTube entrega no máximo ~130 kbps (itags 140/251). Não
 * existe ajuste que traga mais informação do que isso. O que dá para controlar
 * é a perda que *nós* adicionamos — daí o perfil 'original', que só guarda o
 * arquivo como veio.
 */

const BIN_PATH = ytdlp.constants?.YOUTUBE_DL_PATH || null;

/** jobId -> { state, progress, title, file, error } */
const jobs = new Map();

export function getJob(id) {
  return jobs.get(id) || null;
}

function setJob(id, patch) {
  const job = { ...(jobs.get(id) || {}), ...patch, updatedAt: Date.now() };
  jobs.set(id, job);
  return job;
}

/** Descarta jobs concluídos há mais de 10 min para a Map não crescer sem fim. */
function sweepJobs() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [id, job] of jobs) {
    if (job.updatedAt < cutoff && (job.state === 'done' || job.state === 'error')) jobs.delete(id);
  }
}

/** Versão do binário vendorizado. Cacheada — não muda em execução. */
let versionCache;

export async function backendVersion() {
  if (versionCache !== undefined) return versionCache;

  try {
    const { stdout } = await ytdlp.exec('', { version: true });
    versionCache = String(stdout).trim() || null;
  } catch {
    versionCache = null;
  }
  return versionCache;
}

/** Um yt-dlp com mais de ~3 meses costuma parar de extrair. */
export function backendIsStale(version) {
  const match = /^(\d{4})\.(\d{2})\.(\d{2})/.exec(version || '');
  if (!match) return false;

  const released = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Date.now() - released > 90 * 24 * 60 * 60 * 1000;
}

export function backendPath() {
  return BIN_PATH && fs.existsSync(BIN_PATH) ? BIN_PATH : null;
}

export function jsRuntime() {
  return denoPath();
}

// --- conversão ---------------------------------------------------------

/** Converte o áudio bruto em MP3 com as tags ID3 preenchidas. */
function transcode(input, outFile, meta, profile) {
  if (!ffmpegPath) throw new Error('ffmpeg-static não encontrado. Rode "npm install" na pasta server/.');

  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-i', input,
    '-vn',
    '-c:a', 'libmp3lame',
    ...profile.lame,
    '-id3v2_version', '3',
    '-metadata', `title=${meta.title}`,
  ];
  if (meta.artist) args.push('-metadata', `artist=${meta.artist}`);
  if (meta.album) args.push('-metadata', `album=${meta.album}`);
  args.push('-y', outFile);

  return new Promise((resolve, reject) => {
    const ff = spawn(ffmpegPath, args);
    let stderr = '';

    ff.stderr.on('data', (c) => { stderr = (stderr + c).slice(-4000); });
    ff.on('error', reject);
    ff.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `ffmpeg saiu com código ${code}`));
    });
  });
}

/**
 * Grava as tags sem tocar no áudio (-c copy). Usado no perfil 'original':
 * o stream sai bit a bit igual ao que o YouTube mandou.
 */
function tagOnly(input, outFile, meta) {
  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-i', input,
    '-map', '0:a',
    '-c', 'copy',
    '-metadata', `title=${meta.title}`,
  ];
  if (meta.artist) args.push('-metadata', `artist=${meta.artist}`);
  if (meta.album) args.push('-metadata', `album=${meta.album}`);
  args.push('-y', outFile);

  return new Promise((resolve, reject) => {
    const ff = spawn(ffmpegPath, args);
    let stderr = '';

    ff.stderr.on('data', (c) => { stderr = (stderr + c).slice(-4000); });
    ff.on('error', reject);
    ff.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `ffmpeg saiu com código ${code}`));
    });
  });
}

// --- extração -----------------------------------------------------------

/**
 * Seleção de formato.
 *
 * Descarta explicitamente as variantes DRC (compressão de faixa dinâmica),
 * que soam achatadas. Para MP3 prefere o m4a/AAC, que já vem em 44,1 kHz e
 * evita uma reamostragem; para 'original' pega o melhor bitrate disponível.
 */
function formatFlags(profile) {
  const noDrc = 'bestaudio[format_note!*=DRC]';
  return {
    format: `${noDrc}/bestaudio/best`,
    formatSort: profile.transcode ? 'abr,aext:m4a' : 'abr',
  };
}

/**
 * Baixa o melhor áudio disponível e o .info.json na mesma passada.
 * Devolve o caminho do arquivo de áudio bruto.
 */
async function fetchAudio(jobId, videoId, tmpDir, { profile, cookiesFromBrowser }) {
  const runtime = jsRuntime();

  const child = ytdlp.exec(`https://www.youtube.com/watch?v=${videoId}`, {
    ...formatFlags(profile),
    noPlaylist: true,
    noPart: true,
    newline: true,
    retries: 3,
    writeInfoJson: true, // metadados de música sem outra requisição
    output: path.join(tmpDir, 'source.%(ext)s'),
    // sem runtime JS a extração autenticada falha inteira
    ...(runtime ? { jsRuntimes: `deno:${runtime}` } : {}),
    ...(cookiesFromBrowser ? { cookiesFromBrowser } : {}),
  });

  child.stdout?.on('data', (chunk) => {
    // "[download]  42.3% of ~10.00MiB at 1.00MiB/s ETA 00:08"
    // Um chunk pode trazer várias linhas: vale a última, que é a mais recente.
    const matches = [...chunk.toString().matchAll(/\[download\]\s+(\d{1,3}(?:\.\d+)?)%/g)];
    const last = matches.at(-1);
    // Reserva os últimos 8% para a etapa final.
    if (last) setJob(jobId, { progress: Math.round(Number(last[1]) * 0.92) });
  });

  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8000); });

  try {
    await child;
  } catch (err) {
    const lines = stderr.split('\n').filter((l) => /^ERROR/i.test(l));
    throw new Error(lines.join('\n') || err?.message || 'yt-dlp falhou.');
  }

  const files = await fsp.readdir(tmpDir);
  const audio = files.find((f) => f.startsWith('source.') && !f.endsWith('.info.json'));
  if (!audio) throw new Error('yt-dlp terminou sem produzir arquivo de áudio.');

  return path.join(tmpDir, audio);
}

/** Lê o .info.json que o yt-dlp deixou ao lado do áudio. */
async function readInfoJson(tmpDir) {
  try {
    const files = await fsp.readdir(tmpDir);
    const name = files.find((f) => f.endsWith('.info.json'));
    if (!name) return null;
    return JSON.parse(await fsp.readFile(path.join(tmpDir, name), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Completa o que a extensão não mandou. O título e o artista vindos do player
 * têm prioridade — é o que o usuário está vendo na tela.
 */
function mergeMetadata(meta, info) {
  if (!info) return meta;

  const merged = { ...meta };
  if (!merged.title) merged.title = cleanTitle(info.track || info.title);
  if (!merged.artist) {
    const raw = info.artists?.[0] || info.artist || info.uploader || info.channel;
    merged.artist = raw ? String(raw).replace(/\s*-\s*topic\s*$/i, '').trim() : null;
  }
  if (!merged.album) merged.album = info.album || null;

  return merged;
}

// --- orquestração -------------------------------------------------------

/**
 * Baixa uma música e devolve o job. O download roda em background; o cliente
 * acompanha por GET /api/jobs/:id.
 */
export function startDownload({ folder, videoId, title, artist, album, quality, cookiesFromBrowser }) {
  sweepJobs();

  const profile = QUALITY_PROFILES[quality] || QUALITY_PROFILES[DEFAULT_QUALITY];
  const jobId = randomUUID();
  const cleanedTitle = cleanTitle(title);
  setJob(jobId, { id: jobId, state: 'pending', progress: 0, videoId, title: cleanedTitle || videoId });

  (async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ytbmd-'));

    try {
      if (!backendPath()) {
        throw new Error('Binário do yt-dlp não encontrado. Rode "npm install" na pasta server/.');
      }

      setJob(jobId, { state: 'downloading', progress: 0 });
      const source = await fetchAudio(jobId, videoId, tmpDir, { profile, cookiesFromBrowser });

      let meta = { title: cleanedTitle, artist: artist || null, album: album || null };
      meta = mergeMetadata(meta, await readInfoJson(tmpDir));
      if (!meta.title) meta.title = videoId;

      // No perfil 'original' a extensão acompanha o que o YouTube enviou.
      const ext = profile.transcode ? profile.ext : path.extname(source) || '.m4a';
      const staged = path.join(tmpDir, `out${ext}`);

      setJob(jobId, { state: profile.transcode ? 'converting' : 'tagging', progress: 92, title: meta.title });
      if (profile.transcode) await transcode(source, staged, meta, profile);
      else await tagOnly(source, staged, meta);

      setJob(jobId, { state: 'saving', progress: 96 });

      const fileName = uniqueFileName(folder, safeFileName(meta.title, ext));
      const dest = path.join(folder, fileName);
      await fsp.copyFile(staged, dest);
      await addToIndex(folder, { videoId, file: fileName, title: meta.title, artist: meta.artist });

      const stat = await fsp.stat(dest);
      setJob(jobId, {
        state: 'done',
        progress: 100,
        file: fileName,
        track: { videoId, file: fileName, title: meta.title, artist: meta.artist, size: stat.size },
      });
    } catch (err) {
      const stale = backendIsStale(await backendVersion());
      setJob(jobId, {
        state: 'error',
        error: (err?.message || String(err))
          + (stale ? '\n\nO yt-dlp embutido está desatualizado — rode "npm run update-backend".' : ''),
      });
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  })();

  return jobs.get(jobId);
}
