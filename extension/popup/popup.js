/** Popup: pasta de destino, contador e lista de músicas. */

const $ = (id) => document.getElementById(id);

const el = {
  serverStatus: $('serverStatus'),
  serverStatusText: $('serverStatusText'),
  banner: $('banner'),
  bannerText: $('bannerText'),
  refreshBtn: $('refreshBtn'),

  mainView: $('mainView'),
  folderPath: $('folderPath'),
  pickFolderBtn: $('pickFolderBtn'),
  openFolderBtn: $('openFolderBtn'),
  trackCount: $('trackCount'),
  trackList: $('trackList'),
  emptyState: $('emptyState'),
  filterInput: $('filterInput'),
  qualitySelect: $('qualitySelect'),
  qualityHint: $('qualityHint'),
  advanced: $('advanced'),
  cookieSelect: $('cookieSelect'),

  pickerView: $('pickerView'),
  pickerBack: $('pickerBack'),
  pickerPath: $('pickerPath'),
  pickerUp: $('pickerUp'),
  pickerHome: $('pickerHome'),
  pickerNew: $('pickerNew'),
  pickerSelect: $('pickerSelect'),
  dirList: $('dirList'),
  newFolderRow: $('newFolderRow'),
  newFolderName: $('newFolderName'),
  newFolderConfirm: $('newFolderConfirm'),
  newFolderCancel: $('newFolderCancel'),
};

const ICONS = {
  note: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M14 2.5a.75.75 0 0 0-.926-.729l-7 1.75A.75.75 0 0 0 5.5 4.25v6.34A2.75 2.75 0 1 0 7 13v-6.164l5.5-1.375v3.129A2.75 2.75 0 1 0 14 11ZM11.25 12.5a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5m-7 2a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5"/></svg>',
  folder: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M1.75 1A1.75 1.75 0 0 0 0 2.75v10.5C0 14.216.784 15 1.75 15h12.5A1.75 1.75 0 0 0 16 13.25v-8.5A1.75 1.75 0 0 0 14.25 3H7.5a.25.25 0 0 1-.2-.1l-.9-1.2C6.07 1.26 5.55 1 5 1z"/></svg>',
  trash: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M11 1.75V3h2.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H5V1.75C5 .784 5.784 0 6.75 0h2.5C10.216 0 11 .784 11 1.75M4.496 6.675l.66 6.6a.25.25 0 0 0 .249.225h5.19a.25.25 0 0 0 .249-.225l.66-6.6a.75.75 0 0 1 1.492.149l-.66 6.6A1.75 1.75 0 0 1 10.595 15h-5.19a1.75 1.75 0 0 1-1.741-1.575l-.66-6.6a.75.75 0 1 1 1.492-.15M6.5 1.75V3h3V1.75a.25.25 0 0 0-.25-.25h-2.5a.25.25 0 0 0-.25.25"/></svg>',
};

let tracks = [];
let filter = '';
let pickerCwd = null;

// --- comunicação --------------------------------------------------------
function send(action, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ action, ...payload }, (res) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (!res?.ok) return reject(new Error(res?.error || 'Falha na comunicação.'));
      resolve(res.data);
    });
  });
}

function setBanner(text) {
  el.bannerText.textContent = text || '';
  el.banner.hidden = !text;
}

function setServerStatus(mode, text) {
  el.serverStatus.className = `Header__status is-${mode}`;
  el.serverStatusText.textContent = text;
}

// --- utilidades ---------------------------------------------------------
function formatBytes(n) {
  if (!n) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

// --- lista de músicas ---------------------------------------------------
function renderTracks() {
  const needle = filter.trim().toLowerCase();
  const visible = needle
    ? tracks.filter((t) => `${t.title} ${t.artist || ''}`.toLowerCase().includes(needle))
    : tracks;

  el.trackCount.textContent = String(tracks.length);
  el.trackList.replaceChildren();

  if (!visible.length) {
    el.emptyState.hidden = false;
    el.emptyState.querySelector('.Blankslate__heading').textContent =
      tracks.length ? 'Nada encontrado' : 'Nenhuma música ainda';
    return;
  }
  el.emptyState.hidden = true;

  for (const track of visible) {
    const li = document.createElement('li');
    li.className = 'ActionList-item';

    const icon = document.createElement('span');
    icon.className = 'ActionList-item__icon';
    icon.innerHTML = ICONS.note;

    const main = document.createElement('div');
    main.className = 'ActionList-item__main';

    const title = document.createElement('div');
    title.className = 'ActionList-item__title';
    title.textContent = track.title;
    title.title = track.file;

    const meta = document.createElement('div');
    meta.className = 'ActionList-item__meta';
    meta.textContent = [track.artist, formatBytes(track.size), formatDate(track.downloadedAt)]
      .filter(Boolean).join(' · ');

    main.append(title, meta);

    const remove = document.createElement('button');
    remove.className = 'Button Button--danger Button--icon ActionList-item__remove';
    remove.type = 'button';
    remove.title = `Remover "${track.title}"`;
    remove.innerHTML = ICONS.trash;
    remove.addEventListener('click', () => removeTrack(track, li));

    li.append(icon, main, remove);
    el.trackList.append(li);
  }
}

async function removeTrack(track, node) {
  node.style.opacity = '0.5';
  try {
    await send('remove', { videoId: track.videoId, file: track.file });
    tracks = tracks.filter((t) => t.file !== track.file);
    renderTracks();
  } catch (err) {
    node.style.opacity = '1';
    setBanner(err.message);
  }
}

// --- qualidade ----------------------------------------------------------
let qualityProfiles = [];

function renderQuality(profiles, browsers, config) {
  qualityProfiles = profiles || [];

  el.qualitySelect.replaceChildren();
  for (const p of qualityProfiles) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    el.qualitySelect.append(opt);
  }
  el.qualitySelect.value = config.quality || '';
  updateQualityHint();

  el.cookieSelect.replaceChildren();
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'Não usar cookies';
  el.cookieSelect.append(none);

  for (const b of browsers || []) {
    const opt = document.createElement('option');
    opt.value = b;
    opt.textContent = b;
    el.cookieSelect.append(opt);
  }
  el.cookieSelect.value = config.cookiesFromBrowser || '';
  if (config.cookiesFromBrowser) el.advanced.open = true;
}

function updateQualityHint() {
  const profile = qualityProfiles.find((p) => p.id === el.qualitySelect.value);
  el.qualityHint.textContent = profile?.hint || '';
}

async function saveConfigPatch(patch) {
  try {
    await send('setConfig', { patch });
    setBanner('');
  } catch (err) {
    setBanner(err.message);
  }
}

// --- carregamento -------------------------------------------------------
function renderFolder(folder) {
  el.folderPath.textContent = folder || 'Nenhuma pasta selecionada';
  el.folderPath.classList.toggle('is-empty', !folder);
  el.folderPath.title = folder || '';
  el.openFolderBtn.disabled = !folder;
}

async function load() {
  setServerStatus('', 'conectando…');
  setBanner('');

  let health;
  try {
    health = await send('health');
  } catch (err) {
    setServerStatus('offline', 'helper offline');
    setBanner(err.message);
    renderFolder(null);
    tracks = [];
    renderTracks();
    return;
  }

  setServerStatus('online', `conectado · v${health.version}`);
  renderFolder(health.folder);

  // O backend de extração é o que mais quebra; avisa antes de o usuário tentar.
  const backend = health.backend || {};
  if (backend.missing) {
    setBanner('Backend de download ausente. Rode "npm install" na pasta server/.');
  } else if (backend.stale) {
    setBanner(`Backend ${backend.version} está desatualizado e pode falhar. Rode "npm run update-backend".`);
  } else if (!backend.jsRuntime) {
    setBanner('Runtime JavaScript ausente. Downloads autenticados vão falhar — rode "npm install" na pasta server/.');
  }

  try {
    const config = await send('getConfig');
    renderQuality(health.quality, health.browsers, config);
  } catch {
    // sem config o resto do popup ainda funciona
  }

  if (!health.folder) {
    setBanner('Escolha uma pasta de destino para começar a baixar.');
    tracks = [];
    renderTracks();
    return;
  }

  try {
    const library = await send('library');
    if (library.missing) {
      setBanner('A pasta configurada não existe mais. Escolha outra.');
      tracks = [];
    } else {
      tracks = library.tracks;
    }
  } catch (err) {
    setBanner(err.message);
    tracks = [];
  }
  renderTracks();
}

// --- seletor de pasta ---------------------------------------------------
function showPicker(show) {
  el.mainView.hidden = show;
  el.pickerView.hidden = !show;
}

async function navigate(path) {
  try {
    const listing = await send('listDirs', { path });
    pickerCwd = listing;

    el.pickerPath.textContent = listing.path;
    el.pickerPath.title = listing.path;
    el.pickerUp.disabled = !listing.parent;
    el.dirList.replaceChildren();

    if (!listing.dirs.length) {
      const li = document.createElement('li');
      li.className = 'ActionList-item';
      li.style.color = 'var(--fgColor-muted)';
      li.textContent = 'Nenhuma subpasta aqui.';
      el.dirList.append(li);
      return;
    }

    for (const dir of listing.dirs) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.className = 'ActionList-item';
      btn.type = 'button';

      const icon = document.createElement('span');
      icon.className = 'ActionList-item__icon';
      icon.innerHTML = ICONS.folder;

      const name = document.createElement('span');
      name.className = 'ActionList-item__title';
      name.textContent = dir.name;

      btn.append(icon, name);
      btn.addEventListener('click', () => navigate(dir.path));
      li.append(btn);
      el.dirList.append(li);
    }
  } catch (err) {
    setBanner(err.message);
    showPicker(false);
  }
}

async function selectCurrentFolder() {
  if (!pickerCwd) return;

  el.pickerSelect.disabled = true;
  try {
    const config = await send('setFolder', { folder: pickerCwd.path });
    showPicker(false);
    renderFolder(config.folder);
    setBanner('');
    await load();

    // O botão do player precisa reavaliar se a música atual já está na nova pasta.
    const tabs = await chrome.tabs.query({ url: 'https://music.youtube.com/*' });
    for (const tab of tabs) {
      chrome.tabs.sendMessage(tab.id, { type: 'ytbmd:folder-changed' }).catch(() => {});
    }
  } catch (err) {
    setBanner(err.message);
  } finally {
    el.pickerSelect.disabled = false;
  }
}

/**
 * O nome vem de um campo inline em vez de prompt(): um diálogo nativo tira o
 * foco do popup, e o popup da extensão fecha quando perde o foco.
 */
function toggleNewFolder(show) {
  el.newFolderRow.hidden = !show;
  if (show) {
    el.newFolderName.value = '';
    el.newFolderName.focus();
  }
}

async function createFolder() {
  if (!pickerCwd) return;

  const name = el.newFolderName.value.trim();
  if (!name) return el.newFolderName.focus();

  el.newFolderConfirm.disabled = true;
  try {
    const dir = await send('makeDir', { parent: pickerCwd.path, name });
    toggleNewFolder(false);
    await navigate(dir.path);
  } catch (err) {
    setBanner(err.message);
  } finally {
    el.newFolderConfirm.disabled = false;
  }
}

// --- eventos ------------------------------------------------------------
el.refreshBtn.addEventListener('click', load);
el.openFolderBtn.addEventListener('click', () => send('reveal').catch((err) => setBanner(err.message)));
el.filterInput.addEventListener('input', (e) => { filter = e.target.value; renderTracks(); });

el.qualitySelect.addEventListener('change', () => {
  updateQualityHint();
  saveConfigPatch({ quality: el.qualitySelect.value });
});

el.cookieSelect.addEventListener('change', () => {
  saveConfigPatch({ cookiesFromBrowser: el.cookieSelect.value || null });
});

el.pickFolderBtn.addEventListener('click', async () => {
  showPicker(true);
  toggleNewFolder(false);
  await navigate(el.folderPath.title || undefined);
});

el.pickerBack.addEventListener('click', () => showPicker(false));
el.pickerUp.addEventListener('click', () => pickerCwd?.parent && navigate(pickerCwd.parent));
el.pickerHome.addEventListener('click', () => navigate(pickerCwd?.home));
el.pickerNew.addEventListener('click', () => toggleNewFolder(el.newFolderRow.hidden));
el.newFolderConfirm.addEventListener('click', createFolder);
el.newFolderCancel.addEventListener('click', () => toggleNewFolder(false));

el.newFolderName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') createFolder();
  if (e.key === 'Escape') toggleNewFolder(false);
});
el.pickerSelect.addEventListener('click', selectCurrentFolder);

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'ytbmd:library-changed') load();
});

load();
