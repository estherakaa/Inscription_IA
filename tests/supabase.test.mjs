import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

test('the local Supabase client sends RPC requests and reads subjects', async () => {
  const requests = [];
  const context = createContext({
    URL, URLSearchParams, Headers, Request, Response, AbortController,
    crypto: webcrypto,
    WebSocket: class {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    SUPABASE_URL: 'https://example.invalid',
    SUPABASE_ANON_KEY: 'test-key',
    fetch: async (url, options) => {
      requests.push({ url: String(url), method: options.method, body: options.body });
      const result = String(url).includes('/rpc/')
        ? { numero: 1 }
        : [{ id: 'sujet-test', titre: 'Sujet test', etat: 'disponible' }];
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  const vendor = readFileSync(new URL('../js/vendor/supabase.js', import.meta.url), 'utf8');
  const source = readFileSync(new URL('../js/supabase.js', import.meta.url), 'utf8');
  const configImport = "import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config.js';";
  assert.ok(source.includes(configImport));
  runInContext(vendor, context);
  const client = runInContext(
    `(function () { ${source.replace(configImport, '').replaceAll('export const ', 'const ')}\nreturn supabase; })()`,
    context,
  );

  const created = await client.rpc('creer_groupe', { p_membres: [] });
  const subjects = await client.from('sujets').select('id, titre, etat').eq('etat', 'disponible');

  assert.equal(created.error, null);
  assert.equal(created.data.numero, 1);
  assert.equal(subjects.error, null);
  assert.equal(subjects.data[0].titre, 'Sujet test');
  assert.equal(requests[0].url, 'https://example.invalid/rest/v1/rpc/creer_groupe');
  assert.equal(requests[0].method, 'POST');
  assert.deepEqual(JSON.parse(requests[0].body), { p_membres: [] });
  assert.match(requests[1].url, /^https:\/\/example\.invalid\/rest\/v1\/sujets\?/);
});
