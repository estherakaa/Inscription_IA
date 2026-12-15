import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialLinks } from '../scripts/configurer-admin.mjs';

const developerId = '00000000-0000-4000-8000-000000000101';
const professorId = '00000000-0000-4000-8000-000000000102';
const administrators = () => [
  { user_id: developerId, role: 'developpeur', activation_requise: true, activation_par_lien: true },
  { user_id: professorId, role: 'professeur', activation_requise: true, activation_par_lien: true },
];

test('initial setup creates a separate link only for each unactivated account', async () => {
  const admins = administrators();
  admins[0].activation_requise = false;
  const requests = [];
  const links = [];
  const request = async (path, body) => {
    requests.push({ path, body });
    if (path.endsWith(professorId)) return { email: 'prof.mamba@groupes-ia.invalid' };
    if (path.endsWith('/generate_link')) return { hashed_token: 'a'.repeat(64) };
    throw new Error(`Unexpected request: ${path}`);
  };

  assert.equal(await createInitialLinks(admins, request, (name, link) => links.push({ name, link })), 1);
  assert.deepEqual(requests[1].body, { type: 'magiclink', email: 'prof.mamba@groupes-ia.invalid' });
  assert.equal(links[0].name, 'Prof Mamba');
  assert.equal(new URLSearchParams(new URL(links[0].link).hash.slice(1)).get('activation'), 'a'.repeat(64));
});

test('initial setup refuses mismatched accounts before creating links', async () => {
  const requests = [];
  const links = [];
  const request = async (path) => {
    requests.push(path);
    if (path.endsWith(developerId)) return { email: 'phriphrii@groupes-ia.invalid' };
    if (path.endsWith(professorId)) return { email: 'other@example.invalid' };
    throw new Error(`Unexpected request: ${path}`);
  };

  await assert.rejects(createInitialLinks(administrators(), request, (...args) => links.push(args)), /identité/);
  assert.equal(requests.length, 2);
  assert.equal(links.length, 0);
});

test('initial setup does not issue links when both accounts are already active', async () => {
  const admins = administrators().map((admin) => ({ ...admin, activation_requise: false }));
  const request = async () => { throw new Error('Unexpected request'); };
  assert.equal(await createInitialLinks(admins, request, () => assert.fail('Unexpected link')), 0);
});
