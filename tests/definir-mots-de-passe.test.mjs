import test from 'node:test';
import assert from 'node:assert/strict';
import { definirMotsDePasse, motDePasseValide } from '../scripts/definir-mots-de-passe.mjs';

const users = {
  'phriphrii@groupes-ia.invalid': { id: '00000000-0000-4000-8000-000000000101' },
  'prof.mamba@groupes-ia.invalid': { id: '00000000-0000-4000-8000-000000000102' },
};

test('password rules match the database limits', () => {
  assert.equal(motDePasseValide('a'.repeat(5)), false);
  assert.equal(motDePasseValide('a'.repeat(6)), true);
  assert.equal(motDePasseValide('é'.repeat(37)), false);
  assert.equal(motDePasseValide('é'.repeat(36)), true);
});

test('both passwords are asked before any change is written', async () => {
  const events = [];
  const passwords = ['MotDePasseDev123', 'MotDePasseProf456'];
  await definirMotsDePasse({
    trouverUtilisateur: async (email) => users[email],
    demanderMotDePasse: async (nom) => { events.push(`ask:${nom}`); return passwords[events.filter((e) => e.startsWith('ask')).length - 1]; },
    definirMotDePasse: async (id, password) => { events.push(`set:${id}:${password}`); },
    marquerActif: async (id) => { events.push(`activate:${id}`); },
  });
  assert.deepEqual(events.slice(0, 2), ['ask:Phriphrii', 'ask:Prof Mamba']);
  assert.equal(events.filter((e) => e.startsWith('set:')).length, 2);
  assert.equal(events.filter((e) => e.startsWith('activate:')).length, 2);
});

test('a password refused three times stops the setup before any write', async () => {
  const events = [];
  await assert.rejects(definirMotsDePasse({
    trouverUtilisateur: async (email) => users[email],
    demanderMotDePasse: async () => 'court',
    definirMotDePasse: async () => events.push('set'),
    marquerActif: async () => events.push('activate'),
  }), /refusé 3 fois/);
  assert.deepEqual(events, []);
});

test('a missing account stops the setup before asking for passwords', async () => {
  let asked = false;
  await assert.rejects(definirMotsDePasse({
    trouverUtilisateur: async (email) => (email.startsWith('prof') ? undefined : users[email]),
    demanderMotDePasse: async () => { asked = true; return 'MotDePasseProf456'; },
    definirMotDePasse: async () => assert.fail('no write expected'),
    marquerActif: async () => assert.fail('no write expected'),
  }), /introuvable/);
  assert.equal(asked, false);
});
