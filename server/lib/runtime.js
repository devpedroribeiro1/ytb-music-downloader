import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * Localiza o binário do Deno que veio pelo npm.
 *
 * O yt-dlp precisa de um runtime JavaScript para resolver o "n challenge" do
 * YouTube. Sem ele a extração anônima ainda funciona, mas a autenticada falha
 * inteira com "The page needs to be reloaded" — e o próprio yt-dlp avisa que
 * extrair sem runtime está descontinuado.
 *
 * O Node não serve: o yt-dlp exige uma versão mais nova do que a que costuma
 * estar instalada e marca a nossa como "unsupported".
 */
function candidates() {
  const names = process.platform === 'win32' ? ['deno.exe'] : ['deno'];
  const dirs = [];

  try {
    dirs.push(path.dirname(require.resolve('deno/package.json')));
  } catch {
    // pacote ausente: seguimos sem runtime
  }

  const out = [];
  for (const dir of dirs) {
    for (const name of names) {
      out.push(path.join(dir, name), path.join(dir, 'bin', name));
    }
  }
  return out;
}

let cached;

export function denoPath() {
  if (cached !== undefined) return cached;

  cached = candidates().find((p) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  }) || null;

  return cached;
}
