import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function setup({ unavailable = false, networkError = false, confirmChoice = true } = {}) {
  const elements = new Map();
  function makeElement() {
    return {
      hidden: false,
      textContent: '',
      children: [],
      listeners: {},
      addEventListener(event, handler) { this.listeners[event] = handler; },
      replaceChildren() { this.children = []; },
      append(child) { this.children.push(child); },
      setAttribute() {},
      removeAttribute() {},
    };
  }
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, makeElement());
    return elements.get(selector);
  };
  const subject = { id: 'sujet-1', titre: 'Sujet de test', etat: 'disponible' };
  let reservation = null;
  let confirmations = 0;
  const prompts = [];
  let removed = false;
  const supabase = {
    channel() {
      return { on() { return this; }, subscribe() { return this; } };
    },
    async removeChannel() { return 'ok'; },
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        async order() { return { data: reservation || unavailable && confirmations ? [] : [subject], error: null }; },
      };
    },
    async rpc(name, args) {
      if (name === 'confirmer_sujet') {
        confirmations += 1;
        assert.equal(args.p_sujet_id, subject.id);
        if (unavailable) return { error: { message: 'SUJET_INDISPONIBLE' } };
        if (networkError) return { error: { message: 'Network error' } };
        reservation = { sujet_id: subject.id, sujet: subject.titre, statut: 'confirme' };
        return { data: { reservation_id: 'reservation-1' }, error: null };
      }
      assert.equal(name, 'etat_groupe');
      return { data: { numero: 1, membres: [], reservation }, error: null };
    },
  };
  const source = readFileSync(new URL('../js/etudiant.js', import.meta.url), 'utf8');
  runInNewContext(source.replace("import { supabase, PRESENCE_SHARDS, presenceChannelName } from './supabase.js';", ''), {
    supabase,
    PRESENCE_SHARDS: 16,
    presenceChannelName: (shard) => `presence-${shard}`,
    document: {
      visibilityState: 'visible',
      querySelector: element,
      querySelectorAll: () => [],
      createElement: makeElement,
      addEventListener() {},
    },
    localStorage: {
      getItem: () => JSON.stringify({ code: 'TEST', jeton: 'test' }),
      removeItem() { removed = true; },
    },
    window: {
      addEventListener() {},
      confirm(message) {
        prompts.push(message);
        return confirmChoice;
      },
    },
    history: { replaceState() {}, pushState() {} },
    location: { href: 'http://localhost/' },
    setTimeout() {},
    clearTimeout() {},
  });
  return { element, prompts, get confirmations() { return confirmations; }, get removed() { return removed; } };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('confirming the prompt assigns the chosen subject and displays the summary', async () => {
  const app = setup();
  await flush();
  const card = app.element('#subjects-list').children[0];
  card.listeners.click();
  card.listeners.click();
  await flush();
  assert.equal(app.prompts.length, 1);
  assert.match(app.prompts[0], /Sujet de test/);
  assert.match(app.prompts[0], /pas encore validé/);
  assert.equal(app.confirmations, 1);
  assert.equal(app.element('#screen-confirmed').hidden, false);
  assert.equal(app.removed, true);
});

test('cancelling the prompt leaves the subject unassigned', async () => {
  const app = setup({ confirmChoice: false });
  await flush();
  app.element('#subjects-list').children[0].listeners.click();
  await flush();
  assert.equal(app.prompts.length, 1);
  assert.equal(app.confirmations, 0);
  assert.equal(app.element('#screen-subjects').hidden, false);
  assert.equal(app.removed, false);
});

test('a subject taken by another group is not confirmed and the list refreshes', async () => {
  const app = setup({ unavailable: true });
  await flush();
  app.element('#subjects-list').children[0].listeners.click();
  await flush();
  assert.equal(app.confirmations, 1);
  assert.equal(app.element('#screen-subjects').hidden, false);
  assert.equal(app.element('#subjects-empty').hidden, false);
  assert.match(app.element('#message-text').textContent, /choisi par un autre groupe/);
  assert.equal(app.removed, false);
});

test('a failed confirmation keeps the subject card usable for retry', async () => {
  const app = setup({ networkError: true });
  await flush();
  const card = app.element('#subjects-list').children[0];
  card.listeners.click();
  await flush();
  assert.equal(card.children[0].children[0].textContent, 'Sujet de test');
  assert.equal(card.children[1].textContent, 'Confirmer ce sujet');
  assert.equal(card.disabled, false);
  assert.match(app.element('#message-text').textContent, /erreur est survenue/);
  assert.equal(app.removed, false);
});
