import http from 'node:http';
import { URL } from 'node:url';
import { loadConfig, saveConfig, CONFIG_FILE, QUALITY_PROFILES, BROWSERS } from './lib/config.js';
import { listLibrary, findTrack, removeTrack } from './lib/library.js';
import { listDirs, makeDir, reveal } from './lib/fsbrowser.js';
import { startDownload, getJob, backendVersion, backendIsStale, backendPath, jsRuntime } from './lib/downloader.js';
import { assertWritableDir, isVideoId } from './lib/util.js';

const PORT = Number(process.env.YTBMD_PORT || 8787);
const HOST = '127.0.0.1'; // nunca exposto na rede
const VERSION = '1.0.0';

let config = await loadConfig();

/**
 * Guarda de origem. O helper só aceita chamadas da extensão.
 * Uma página web qualquer não consegue forjar Origin, e o header
 * obrigatório X-YTBMD força preflight — que esta mesma checagem rejeita.
 */
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // fetch do service worker / curl local
  return origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://');
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-YTBMD');
  res.setHeader('Access-Control-Max-Age', '600');
}

function send(res, status, body) {
  const payload = JSON.stringify(body ?? {});
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > limit) {
        reject(new Error('Corpo da requisição grande demais.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

function requireFolder() {
  if (!config.folder) {
    const err = new Error('Nenhuma pasta selecionada. Escolha uma pasta no popup da extensão.');
    err.status = 409;
    throw err;
  }
  return config.folder;
}

async function route(req, res, url) {
  const { pathname } = url;
  const q = url.searchParams;
  const method = req.method;

  // --- status ---------------------------------------------------------
  if (method === 'GET' && pathname === '/api/health') {
    const version = await backendVersion();
    return send(res, 200, {
      ok: true,
      version: VERSION,
      folder: config.folder,
      configFile: CONFIG_FILE,
      platform: process.platform,
      backend: {
        version,
        stale: backendIsStale(version),
        // o binário vem no npm install; ausente só se a instalação falhou
        missing: !backendPath(),
        // sem runtime JS a extração autenticada falha por completo
        jsRuntime: Boolean(jsRuntime()),
      },
      quality: Object.entries(QUALITY_PROFILES).map(([id, p]) => ({
        id, label: p.label, hint: p.hint, lossless: !p.transcode,
      })),
      browsers: BROWSERS,
    });
  }

  // --- pasta de destino ------------------------------------------------
  if (method === 'GET' && pathname === '/api/config') {
    return send(res, 200, config);
  }

  if (method === 'PUT' && pathname === '/api/config') {
    const body = await readBody(req);
    const next = { ...config };

    if (body.folder !== undefined) {
      next.folder = assertWritableDir(body.folder); // lança se não existir / sem permissão
    }
    if (body.quality !== undefined) {
      if (!QUALITY_PROFILES[body.quality]) {
        throw Object.assign(new Error('Perfil de qualidade inválido.'), { status: 400 });
      }
      next.quality = body.quality;
    }
    if (body.cookiesFromBrowser !== undefined) {
      const value = body.cookiesFromBrowser;
      if (value !== null && !BROWSERS.includes(value)) {
        throw Object.assign(new Error('Navegador não suportado.'), { status: 400 });
      }
      next.cookiesFromBrowser = value;
    }

    config = await saveConfig(next);
    return send(res, 200, config);
  }

  // --- navegador de pastas ---------------------------------------------
  if (method === 'GET' && pathname === '/api/fs/list') {
    return send(res, 200, await listDirs(q.get('path')));
  }

  if (method === 'POST' && pathname === '/api/fs/mkdir') {
    const body = await readBody(req);
    return send(res, 200, await makeDir(body.parent, body.name));
  }

  if (method === 'POST' && pathname === '/api/fs/reveal') {
    return send(res, 200, reveal(requireFolder()));
  }

  // --- biblioteca -------------------------------------------------------
  if (method === 'GET' && pathname === '/api/library') {
    return send(res, 200, await listLibrary(config.folder));
  }

  if (method === 'GET' && pathname === '/api/library/status') {
    const track = await findTrack(config.folder, {
      videoId: q.get('videoId'),
      title: q.get('title'),
    });
    return send(res, 200, { downloaded: Boolean(track), track, folder: config.folder });
  }

  if (method === 'DELETE' && pathname === '/api/library') {
    const folder = requireFolder();
    const result = await removeTrack(folder, { videoId: q.get('videoId'), file: q.get('file') });
    return send(res, 200, { ok: true, ...result });
  }

  // --- download ---------------------------------------------------------
  if (method === 'POST' && pathname === '/api/download') {
    const folder = requireFolder();
    const body = await readBody(req);

    if (!isVideoId(body.videoId)) {
      throw Object.assign(new Error('videoId inválido.'), { status: 400 });
    }

    const existing = await findTrack(folder, { videoId: body.videoId, title: body.title });
    if (existing) return send(res, 200, { state: 'done', progress: 100, alreadyExists: true, track: existing });

    const job = startDownload({
      folder,
      videoId: body.videoId,
      title: body.title,
      artist: body.artist,
      album: body.album,
      quality: config.quality,
      cookiesFromBrowser: config.cookiesFromBrowser,
    });
    return send(res, 202, job);
  }

  if (method === 'GET' && pathname.startsWith('/api/jobs/')) {
    const job = getJob(pathname.slice('/api/jobs/'.length));
    if (!job) throw Object.assign(new Error('Job não encontrado.'), { status: 404 });
    return send(res, 200, job);
  }

  throw Object.assign(new Error('Rota não encontrada.'), { status: 404 });
}

const server = http.createServer(async (req, res) => {
  applyCors(req, res);

  if (!originAllowed(req)) return send(res, 403, { error: 'Origem não autorizada.' });
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  try {
    await route(req, res, url);
  } catch (err) {
    const status = err?.status || (err?.code === 'ENOENT' ? 404 : err?.code === 'EACCES' ? 403 : 500);
    const message = err?.code === 'ENOENT' ? 'Pasta ou arquivo não encontrado.'
      : err?.code === 'EACCES' ? 'Sem permissão de escrita nessa pasta.'
      : err?.code === 'EEXIST' ? 'Já existe uma pasta com esse nome.'
      : err?.message || 'Erro interno.';
    if (!res.headersSent) send(res, status, { error: message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  YT Music Downloader — helper local`);
  console.log(`  ➜ http://${HOST}:${PORT}`);
  console.log(`  ➜ pasta atual: ${config.folder || '(nenhuma — escolha no popup da extensão)'}`);
  console.log(`  ➜ config: ${CONFIG_FILE}\n`);
});

process.on('SIGINT', () => { server.close(); process.exit(0); });
