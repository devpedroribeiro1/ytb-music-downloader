/**
 * Service worker: único ponto que fala com o helper local.
 *
 * O content script não pode chamar 127.0.0.1 direto — o fetch dele carrega a
 * origem de music.youtube.com e o CORS barraria. Aqui o fetch sai com a origem
 * chrome-extension://, que é justamente a que o helper aceita.
 */

const DEFAULT_SERVER = 'http://127.0.0.1:8787';

async function serverUrl() {
  const { serverUrl } = await chrome.storage.local.get('serverUrl');
  return (serverUrl || DEFAULT_SERVER).replace(/\/+$/, '');
}

async function api(path, { method = 'GET', body, timeout = 20000 } = {}) {
  const base = await serverUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(base + path, {
      method,
      headers: {
        'X-YTBMD': '1', // força preflight: páginas web não conseguem forjar
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Helper respondeu ${res.status}`);
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('O helper local não respondeu a tempo.');
    if (err instanceof TypeError) {
      throw new Error('Helper local offline. Rode "npm start" na pasta server/.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Acompanha um job até terminar, empurrando o progresso para a aba de origem. */
async function trackJob(jobId, tabId, videoId) {
  const deadline = Date.now() + 5 * 60 * 1000;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 700));

    let job;
    try {
      job = await api(`/api/jobs/${jobId}`);
    } catch (err) {
      return notifyTab(tabId, { type: 'ytbmd:job', videoId, state: 'error', error: err.message });
    }

    notifyTab(tabId, { type: 'ytbmd:job', videoId, ...job });

    if (job.state === 'done' || job.state === 'error') {
      chrome.runtime.sendMessage({ type: 'ytbmd:library-changed' }).catch(() => {});
      return job;
    }
  }

  return notifyTab(tabId, {
    type: 'ytbmd:job',
    videoId,
    state: 'error',
    error: 'Tempo esgotado no download.',
  });
}

function notifyTab(tabId, message) {
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, message).catch(() => {}); // aba pode ter fechado
}

const handlers = {
  health: () => api('/api/health', { timeout: 4000 }),
  getConfig: () => api('/api/config'),
  setFolder: ({ folder }) => api('/api/config', { method: 'PUT', body: { folder } }),
  setConfig: ({ patch }) => api('/api/config', { method: 'PUT', body: patch }),
  listDirs: ({ path }) => api(`/api/fs/list${path ? `?path=${encodeURIComponent(path)}` : ''}`),
  makeDir: ({ parent, name }) => api('/api/fs/mkdir', { method: 'POST', body: { parent, name } }),
  reveal: () => api('/api/fs/reveal', { method: 'POST' }),
  library: () => api('/api/library'),

  status: ({ videoId, title }) => {
    const params = new URLSearchParams();
    if (videoId) params.set('videoId', videoId);
    if (title) params.set('title', title);
    return api(`/api/library/status?${params}`);
  },

  remove: ({ videoId, file }) => {
    const params = new URLSearchParams();
    if (videoId) params.set('videoId', videoId);
    if (file) params.set('file', file);
    return api(`/api/library?${params}`, { method: 'DELETE' });
  },

  download: async ({ videoId, title, artist, album }, sender) => {
    const job = await api('/api/download', {
      method: 'POST',
      body: { videoId, title, artist, album },
    });

    if (job.state === 'done') {
      chrome.runtime.sendMessage({ type: 'ytbmd:library-changed' }).catch(() => {});
      return job;
    }

    trackJob(job.id, sender?.tab?.id, videoId); // não bloqueia a resposta
    return job;
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = handlers[msg?.action];
  if (!handler) return false;

  Promise.resolve(handler(msg, sender))
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));

  return true; // resposta assíncrona
});
