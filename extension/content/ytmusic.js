/**
 * Injeta o botão de download no canto inferior direito do #song-media-window
 * e mantém o estado dele sincronizado com a pasta da biblioteca.
 */
(() => {
  const BTN_ID = 'ytbmd-button';

  // Alvo pedido; o player bar é o plano B para quando o player grande
  // não está montado (navegação por playlist, janela estreita).
  const MOUNT_SELECTORS = ['#song-media-window', 'ytmusic-player-bar'];

  const ICONS = {
    download: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M2.75 14A1.75 1.75 0 0 1 1 12.25v-2.5a.75.75 0 0 1 1.5 0v2.5c0 .138.112.25.25.25h10.5a.25.25 0 0 0 .25-.25v-2.5a.75.75 0 0 1 1.5 0v2.5A1.75 1.75 0 0 1 13.25 14Z"/><path fill="currentColor" d="M7.25 7.689V2a.75.75 0 0 1 1.5 0v5.689l1.97-1.969a.749.749 0 1 1 1.06 1.06l-3.25 3.25a.75.75 0 0 1-1.06 0L4.22 6.78a.749.749 0 1 1 1.06-1.06z"/></svg>',
    trash: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M11 1.75V3h2.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H5V1.75C5 .784 5.784 0 6.75 0h2.5C10.216 0 11 .784 11 1.75M4.496 6.675l.66 6.6a.25.25 0 0 0 .249.225h5.19a.25.25 0 0 0 .249-.225l.66-6.6a.75.75 0 0 1 1.492.149l-.66 6.6A1.75 1.75 0 0 1 10.595 15h-5.19a1.75 1.75 0 0 1-1.741-1.575l-.66-6.6a.75.75 0 1 1 1.492-.15M6.5 1.75V3h3V1.75a.25.25 0 0 0-.25-.25h-2.5a.25.25 0 0 0-.25.25"/></svg>',
    alert: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368ZM8 5a.75.75 0 0 1 .75.75v2.5a.75.75 0 0 1-1.5 0v-2.5A.75.75 0 0 1 8 5m1 6a1 1 0 1 1-2 0 1 1 0 0 1 2 0"/></svg>',
  };

  let button = null;
  let currentTrack = null;
  let state = 'unknown'; // unknown | available | downloaded | working | offline | error
  let progress = 0;
  let message = '';
  let libraryFile = null;
  let busy = false;

  // --- comunicação com o service worker --------------------------------
  function send(action, payload = {}) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ action, ...payload }, (res) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!res?.ok) return reject(new Error(res?.error || 'Falha na comunicação.'));
        resolve(res.data);
      });
    });
  }

  // --- montagem ---------------------------------------------------------
  function findHost() {
    for (const selector of MOUNT_SELECTORS) {
      const host = document.querySelector(selector);
      if (host) return host;
    }
    return null;
  }

  function buildButton() {
    const el = document.createElement('button');
    el.id = BTN_ID;
    el.className = 'ytbmd-btn';
    el.type = 'button';
    el.addEventListener('click', onClick);

    el.innerHTML = `
      <span class="ytbmd-btn__progress" aria-hidden="true"></span>
      <span class="ytbmd-btn__content">
        <span class="ytbmd-btn__icon"></span>
        <span class="ytbmd-btn__label"></span>
      </span>`;
    return el;
  }

  function mount() {
    const host = findHost();
    if (!host) return false;

    if (button && button.parentElement === host) return true;
    if (!button) button = buildButton();

    // O host precisa criar contexto de posicionamento para o canto inferior direito.
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';

    host.classList.add('ytbmd-host');
    host.appendChild(button);
    render();
    return true;
  }

  // --- renderização -----------------------------------------------------
  const VIEWS = {
    available: { label: 'Download Music', icon: ICONS.download, mod: 'is-download' },
    downloaded: { label: 'Remove Music', icon: ICONS.trash, mod: 'is-remove' },
    working: { label: 'Downloading…', icon: ICONS.download, mod: 'is-working' },
    unknown: { label: 'Download Music', icon: ICONS.download, mod: 'is-download' },
    offline: { label: 'Helper offline', icon: ICONS.alert, mod: 'is-offline' },
    error: { label: 'Tentar de novo', icon: ICONS.alert, mod: 'is-offline' },
  };

  function render() {
    if (!button) return;

    const view = VIEWS[state] || VIEWS.unknown;
    button.className = `ytbmd-btn ${view.mod}`;
    button.querySelector('.ytbmd-btn__icon').innerHTML = view.icon;

    const label = state === 'working' && progress > 0 ? `Downloading ${progress}%` : view.label;
    button.querySelector('.ytbmd-btn__label').textContent = label;

    button.querySelector('.ytbmd-btn__progress').style.width =
      state === 'working' ? `${Math.max(progress, 4)}%` : '0%';

    button.disabled = busy || state === 'working' || !currentTrack;
    button.title = message
      || (state === 'downloaded' ? `Salva como "${libraryFile || ''}" — clique para remover`
        : state === 'offline' ? 'Inicie o helper: npm start na pasta server/'
        : currentTrack ? `Baixar "${currentTrack.title}" como MP3`
        : 'Nenhuma música tocando');
  }

  function setState(next, extra = {}) {
    state = next;
    progress = extra.progress ?? (next === 'working' ? progress : 0);
    message = extra.message || '';
    if ('file' in extra) libraryFile = extra.file;
    render();
  }

  // --- estado da música -------------------------------------------------
  async function refreshStatus() {
    if (!currentTrack) return;
    const asked = currentTrack.videoId;

    try {
      const res = await send('status', { videoId: asked, title: currentTrack.title });
      if (currentTrack?.videoId !== asked) return; // a música mudou no meio

      if (!res.folder) {
        return setState('offline', { message: 'Escolha a pasta de destino no popup da extensão.' });
      }
      setState(res.downloaded ? 'downloaded' : 'available', { file: res.track?.file || null });
    } catch (err) {
      if (currentTrack?.videoId !== asked) return;
      setState('offline', { message: err.message });
    }
  }

  function onTrack(track) {
    if (!track?.videoId) return;
    if (currentTrack?.videoId === track.videoId) return;

    currentTrack = track;
    progress = 0;
    setState('unknown');
    refreshStatus();
  }

  // --- ações ------------------------------------------------------------
  async function onClick() {
    if (!currentTrack || busy) return;

    if (state === 'downloaded') return removeTrack();
    if (state === 'available' || state === 'error' || state === 'unknown') return downloadTrack();
    if (state === 'offline') return refreshStatus(); // botão vira "tentar de novo"
  }

  async function downloadTrack() {
    busy = true;
    setState('working', { progress: 0 });

    try {
      const job = await send('download', {
        videoId: currentTrack.videoId,
        title: currentTrack.title,
        artist: currentTrack.artist,
      });

      if (job.state === 'done') setState('downloaded', { file: job.track?.file });
      // caso contrário, o progresso chega por mensagem do service worker
    } catch (err) {
      setState('error', { message: err.message });
    } finally {
      busy = false;
      render();
    }
  }

  async function removeTrack() {
    busy = true;
    render();

    try {
      await send('remove', { videoId: currentTrack.videoId, file: libraryFile });
      setState('available', { file: null });
    } catch (err) {
      setState('error', { message: err.message });
    } finally {
      busy = false;
      render();
    }
  }

  // --- eventos ----------------------------------------------------------
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.data?.source !== 'ytbmd-bridge') return;
    if (event.data.type === 'track') onTrack(event.data.track);
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'ytbmd:job') {
      if (msg.videoId !== currentTrack?.videoId) return; // job de uma música anterior

      if (msg.state === 'done') setState('downloaded', { file: msg.track?.file || msg.file });
      else if (msg.state === 'error') setState('error', { message: msg.error });
      else setState('working', { progress: msg.progress || 0 });
    }

    if (msg?.type === 'ytbmd:folder-changed') refreshStatus();
  });

  function requestTrack() {
    window.postMessage({ source: 'ytbmd-content', type: 'request-track' }, window.location.origin);
  }

  // O YTM remonta trechos da UI o tempo todo; o observer devolve o botão ao lugar.
  const observer = new MutationObserver(() => {
    if (!button || !button.isConnected) {
      if (mount()) requestTrack();
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  if (mount()) requestTrack();
  setInterval(() => { if (!button?.isConnected) mount(); }, 3000);
})();
