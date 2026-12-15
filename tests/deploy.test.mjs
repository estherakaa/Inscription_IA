import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

test('deployment contains only site files and refuses to overwrite an existing output', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'ia-deploy-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../scripts/prepare-deploy.mjs', import.meta.url));
  const output = join(directory, 'dist');

  execFileSync(process.execPath, [script], { cwd: directory });
  assert.deepEqual(readdirSync(output).sort(), [
    'css',
    'gestion-8a4a1079d2c5b73909a8ce2fe87772f4.html',
    'index.html',
    'js',
  ]);
  const files = (directory) => readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return files(path);
      assert.ok(entry.isFile());
      return relative(output, path);
    });
  assert.deepEqual(files(output).sort(), [
    'index.html',
    'gestion-8a4a1079d2c5b73909a8ce2fe87772f4.html',
    ...['admin.css', 'style.css'].map((name) => join('css', name)),
    ...['admin.js', 'config.js', 'etudiant.js', 'export.js', 'password.js', 'supabase.js'].map((name) => join('js', name)),
    join('js', 'vendor', 'supabase.js'),
    ...['auth-js', 'functions-js', 'iceberg-js', 'phoenix', 'postgrest-js', 'realtime-js', 'storage-js', 'supabase-js', 'tslib']
      .map((name) => join('js', 'vendor', 'licenses', `${name}.txt`)),
  ].sort());
  assert.deepEqual(
    readFileSync(join(output, 'js', 'vendor', 'supabase.js')),
    readFileSync(new URL('../js/vendor/supabase.js', import.meta.url)),
  );

  const sentinel = join(output, 'existing.txt');
  writeFileSync(sentinel, 'do not overwrite');
  const retry = spawnSync(process.execPath, [script], { cwd: directory });
  assert.notEqual(retry.status, 0);
  assert.equal(readFileSync(sentinel, 'utf8'), 'do not overwrite');
});
