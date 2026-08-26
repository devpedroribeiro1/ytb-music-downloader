import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

/**
 * O File System Access API do Chrome não expõe o caminho real da pasta
 * escolhida, e o helper precisa desse caminho para gravar os arquivos.
 * Por isso o seletor de pasta é servido daqui: o popup navega pela árvore
 * de diretórios via esta API.
 */
export async function listDirs(target) {
  const dir = target ? path.resolve(target) : os.homedir();
  const entries = await fsp.readdir(dir, { withFileTypes: true });

  const dirs = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.')) continue; // esconde ocultas, como um seletor nativo
    dirs.push({ name: entry.name, path: path.join(dir, entry.name) });
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));

  const parent = path.dirname(dir);
  return {
    path: dir,
    name: path.basename(dir) || dir,
    parent: parent === dir ? null : parent,
    home: os.homedir(),
    separator: path.sep,
    dirs,
  };
}

export async function makeDir(parent, name) {
  const clean = String(name || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '').trim();
  if (!clean) throw new Error('Nome de pasta inválido.');

  const full = path.join(path.resolve(parent), clean);
  await fsp.mkdir(full, { recursive: false });
  return { path: full, name: clean };
}

/** Abre a pasta no gerenciador de arquivos do sistema. */
export function reveal(target) {
  const dir = path.resolve(target);
  const cmd = process.platform === 'darwin' ? 'open'
    : process.platform === 'win32' ? 'explorer'
    : 'xdg-open';
  spawn(cmd, [dir], { detached: true, stdio: 'ignore' }).unref();
  return { opened: dir };
}
