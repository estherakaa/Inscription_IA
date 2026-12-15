import test from 'node:test';
import assert from 'node:assert/strict';
import { changePassword } from '../js/password.js';

test('changing a password verifies the current one before updating it', async () => {
  const calls = [];
  const supabase = { auth: {
    async getUser() {
      return { data: { user: { email: 'admin@example.invalid' } }, error: null };
    },
    async signInWithPassword(credentials) {
      calls.push(['signIn', credentials]);
      return { error: null };
    },
    async updateUser(attributes) {
      calls.push(['update', attributes]);
      return { error: null };
    },
  } };

  await changePassword(supabase, 'ancien-mot-de-passe', 'nouveau-mot-de-passe');
  assert.deepEqual(calls, [
    ['signIn', { email: 'admin@example.invalid', password: 'ancien-mot-de-passe' }],
    ['update', { current_password: 'ancien-mot-de-passe', password: 'nouveau-mot-de-passe' }],
  ]);
});

test('a wrong current password never updates the account', async () => {
  let updated = false;
  const supabase = { auth: {
    async getUser() {
      return { data: { user: { email: 'admin@example.invalid' } }, error: null };
    },
    async signInWithPassword() {
      return { error: { status: 400 } };
    },
    async updateUser() {
      updated = true;
      return { error: null };
    },
  } };

  await assert.rejects(
    changePassword(supabase, 'mauvais-mot-de-passe', 'nouveau-mot-de-passe'),
    /Mot de passe actuel incorrect/,
  );
  assert.equal(updated, false);
});

test('invalid new passwords are rejected before contacting the service', async () => {
  const supabase = { auth: {
    async getUser() {
      throw new Error('Unexpected request');
    },
  } };

  await assert.rejects(changePassword(supabase, 'ancien-mot-de-passe', 'court'), /12 caractères/);
  await assert.rejects(changePassword(supabase, 'ancien-mot-de-passe', 'é'.repeat(37)), /72 octets/);
  await assert.rejects(
    changePassword(supabase, 'ancien-mot-de-passe', 'ancien-mot-de-passe'),
    /différent/,
  );
});
