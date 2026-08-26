import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const CONFIG_DIR = path.join(os.homedir(), '.ytbmd');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

/**
 * Perfis de qualidade.
 *
 * O YouTube entrega no máximo ~130 kbps, então nenhum ajuste aqui aumenta a
 * informação que chega. O que muda é quanta perda a *nossa* etapa adiciona:
 * 'original' não reconverte nada e é o único perfil sem perda extra.
 */
export const QUALITY_PROFILES = {
  original: {
    label: 'Original (sem reconversão)',
    hint: 'Guarda o áudio exatamente como o YouTube envia (.m4a). Máxima qualidade possível.',
    transcode: false,
  },
  'mp3-v0': {
    label: 'MP3 V0 (~245 kbps)',
    hint: 'Transparente para uma fonte de 130 kbps e ~40% menor que o 320 CBR.',
    transcode: true,
    lame: ['-q:a', '0'],
    ext: '.mp3',
  },
  'mp3-320': {
    label: 'MP3 320 kbps',
    hint: 'Bitrate fixo no máximo. Compatibilidade máxima, arquivos maiores.',
    transcode: true,
    lame: ['-b:a', '320k'],
    ext: '.mp3',
  },
};

export const DEFAULT_QUALITY = 'mp3-v0';

/** Navegadores aceitos pelo --cookies-from-browser do yt-dlp. */
export const BROWSERS = ['chrome', 'chromium', 'brave', 'edge', 'firefox', 'opera', 'vivaldi', 'safari'];

const DEFAULTS = {
  folder: null,
  quality: DEFAULT_QUALITY,
  cookiesFromBrowser: null, // opt-in: lê os cookies do navegador do usuário
};

function sanitize(data) {
  const config = { ...DEFAULTS };

  if (typeof data?.folder === 'string') config.folder = data.folder;
  if (QUALITY_PROFILES[data?.quality]) config.quality = data.quality;
  if (BROWSERS.includes(data?.cookiesFromBrowser)) config.cookiesFromBrowser = data.cookiesFromBrowser;

  return config;
}

export async function loadConfig() {
  try {
    return sanitize(JSON.parse(await fsp.readFile(CONFIG_FILE, 'utf8')));
  } catch {
    return { ...DEFAULTS };
  }
}

export async function saveConfig(config) {
  const clean = sanitize(config);
  await fsp.mkdir(CONFIG_DIR, { recursive: true });
  await fsp.writeFile(CONFIG_FILE, JSON.stringify(clean, null, 2), 'utf8');
  return clean;
}

export { CONFIG_FILE };
