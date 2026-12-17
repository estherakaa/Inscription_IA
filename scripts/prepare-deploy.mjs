import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve('dist');

rmSync(output, { recursive: true, force: true });
mkdirSync(output);
for (const name of [
  'index.html',
  'confirmation.html',
  'gestion-8a4a1079d2c5b73909a8ce2fe87772f4.html',
  'css',
  'js',
]) {
  cpSync(join(source, name), join(output, name), { recursive: true });
}
