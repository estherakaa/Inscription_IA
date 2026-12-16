import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function setup({
  unavailable = false,
  networkError = false,
  deferredConfirmation = false,
  failSubjectsAfterConfirmation = false,
  members = [],
  formValues = {},
} = {}) {
  const elements = new Map();
  const windowListeners = {};
  function makeElement() {
    return {
      hidden: false,
      open: false,
      textContent: '',
      children: [],
      listeners: {},
      addEventListener(event, handler) { this.listeners[event] = handler; },
      replaceChildren() { this.children = []; },
      append(child) { this.children.push(child); },
      setAttribute() {},
      removeAttribute() {},
      focus() { this.focused = true; },
      reportValidity() { return true; },
      reset() {},
      scrollIntoView() { this.scrolledIntoView = true; },
      showModal() { this.open = true; },
      close() { this.open = false; },
    };
  }
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, makeElement());
    return elements.get(selector);
  };
  const subject = { id: 'sujet-1', titre: 'Sujet de test', etat: 'disponible' };
  let groupMembers = members;
  let createdMembers = null;
  let reservation = null;
  let confirmations = 0;
  let removed = false;
  let releaseConfirmation;
  const confirmationGate = new Promise((resolve) => {
    releaseConfirmation = resolve;
  });
  const supabase = {
    channel() {
      return { on() { return this; }, subscribe() { return this; } };
    },
    async removeChannel() { return 'ok'; },
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        async order() {
          if (reservation && failSubjectsAfterConfirmation) return { data: null, error: { message: 'Network error' } };
          return { data: reservation || unavailable && confirmations ? [] : [subject], error: null };
        },
      };
    },
    async rpc(name, args) {
      rpcCalls.push(name);
      if (name === 'creer_groupe') {
        createdMembers = args.p_membres;
        groupMembers = args.p_membres.map((member, index) => ({
          nom: member.nom,
          role: index === 0 ? 'chef' : 'membre',
        }));
        return { data: { code: 'NEW', jeton: 'TOKEN' }, error: null };
      }
      if (name === 'confirmer_sujet') {
        confirmations += 1;
        assert.equal(args.p_sujet_id, subject.id);
        if (deferredConfirmation) await confirmationGate;
        if (unavailable) return { error: { message: 'SUJET_INDISPONIBLE' } };
        if (networkError) return { error: { message: 'Network error' } };
        reservation = { sujet_id: subject.id, sujet: subject.titre, statut: 'confirme' };
        return { data: { reservation_id: 'reservation-1' }, error: null };
      }
      assert.equal(name, 'etat_groupe');
      return { data: { numero: 1, membres: groupMembers, reservation }, error: null };
    },
  };
  const rpcCalls = [];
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
      setItem() {},
      removeItem() { removed = true; },
    },
    FormData: class {
      get(name) { return formValues[name] ?? null; }
    },
    window: { addEventListener(event, handler) { windowListeners[event] = handler; } },
    history: { replaceState() {}, pushState() {} },
    location: { href: 'http://localhost/' },
    setTimeout() {},
    clearTimeout() {},
  });
  return {
    element,
    windowListeners,
    releaseConfirmation,
    rpcCalls,
    get createdMembers() { return createdMembers; },
    get confirmations() { return confirmations; },
    get removed() { return removed; },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('confirming the prompt assigns the chosen subject and displays the summary', async () => {
  const app = setup();
  await flush();
  const card = app.element('#subjects-list').children[0];
  card.listeners.click();
  assert.equal(app.element('#subject-dialog').open, true);
  assert.equal(app.element('#subject-dialog-subject').textContent, 'Sujet de test');
  assert.equal(app.confirmations, 0);
  app.element('#confirm-subject-button').listeners.click();
  app.element('#confirm-subject-button').listeners.click();
  await flush();
  assert.equal(app.confirmations, 1);
  assert.equal(app.element('#subject-dialog').open, false);
  assert.equal(app.element('#screen-confirmed').hidden, false);
  assert.equal(app.removed, true);
});

test('cancelling the prompt leaves the subject unassigned', async () => {
  const app = setup();
  await flush();
  app.element('#subjects-list').children[0].listeners.click();
  app.element('#cancel-subject-button').listeners.click();
  await flush();
  assert.equal(app.element('#subject-dialog').open, false);
  assert.equal(app.confirmations, 0);
  assert.equal(app.element('#screen-subjects').hidden, false);
  assert.equal(app.removed, false);
});

test('the dialog cannot be dismissed while confirmation is in progress', async () => {
  const app = setup({ deferredConfirmation: true });
  await flush();
  app.element('#subjects-list').children[0].listeners.click();
  app.element('#confirm-subject-button').listeners.click();
  assert.equal(app.element('#cancel-subject-button').disabled, true);
  app.element('#cancel-subject-button').listeners.click();
  let prevented = false;
  app.element('#subject-dialog').listeners.cancel({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(app.element('#subject-dialog').open, true);
  app.releaseConfirmation();
  await flush();
  assert.equal(app.element('#screen-confirmed').hidden, false);
  assert.equal(app.element('#cancel-subject-button').disabled, false);
});

test('a subject taken by another group is not confirmed and the list refreshes', async () => {
  const app = setup({ unavailable: true });
  await flush();
  app.element('#subjects-list').children[0].listeners.click();
  app.element('#confirm-subject-button').listeners.click();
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
  app.element('#confirm-subject-button').listeners.click();
  await flush();
  assert.equal(card.children[0].children[0].textContent, 'Sujet de test');
  assert.equal(card.children[1].textContent, 'Choisir ce sujet');
  assert.equal(app.element('#subject-dialog').open, false);
  assert.match(app.element('#message-text').textContent, /erreur est survenue/);
  assert.equal(app.element('#message').scrolledIntoView, true);
  assert.equal(app.removed, false);
});

test('leaving warns until the reservation is confirmed', async () => {
  const app = setup();
  await flush();
  let prevented = false;
  const event = { preventDefault() { prevented = true; }, returnValue: undefined };
  app.windowListeners.beforeunload(event);
  assert.equal(prevented, true);
  assert.equal(event.returnValue, '');

  app.element('#subjects-list').children[0].listeners.click();
  app.element('#confirm-subject-button').listeners.click();
  await flush();
  prevented = false;
  app.windowListeners.beforeunload(event);
  assert.equal(prevented, false);
});

test('confirmation displays the summary even if the subjects list becomes unavailable', async () => {
  const app = setup({ failSubjectsAfterConfirmation: true });
  await flush();
  app.element('#subjects-list').children[0].listeners.click();
  app.element('#confirm-subject-button').listeners.click();
  await flush();
  assert.equal(app.element('#screen-confirmed').hidden, false);
  assert.equal(app.removed, true);
});

test('a solo registration is labeled as a student in the selection and confirmation summaries', async () => {
  const app = setup({ members: [{ nom: 'Étudiant Seul', role: 'chef' }] });
  await flush();
  assert.equal(app.element('#message-text').textContent, '');
  assert.equal(app.element('#group-summary').textContent, 'Étudiant 001 · Étudiant Seul');
  app.element('#subjects-list').children[0].listeners.click();
  app.element('#confirm-subject-button').listeners.click();
  await flush();
  const summary = app.element('#confirmed-summary');
  assert.equal(summary.children[0].children[0].textContent, 'Étudiant');
  assert.equal(summary.children[2].textContent, 'Vos informations');
  assert.equal(summary.children[3].children[0].children[1].textContent, 'Étudiant');
});

test('submission without an explicit participant count is blocked with a clear prompt', async () => {
  const app = setup();
  const event = { preventDefault() { this.prevented = true; } };
  await app.element('#group-form').listeners.submit(event);
  assert.equal(event.prevented, true);
  assert.equal(app.element('#member-count').focused, true);
  assert.match(app.element('#message-text').textContent, /Choisissez d’abord/);
  assert.equal(app.rpcCalls.includes('creer_groupe'), false);
});

test('the chosen participant count controls submitted members and normalizes name whitespace', async () => {
  const expectedMembers = [
    { nom: 'Chef Nom', email: 'chef@example.invalid' },
    { nom: 'Deuxième Nom', email: 'deuxieme@example.invalid' },
    { nom: 'Troisième Nom', email: 'troisieme@example.invalid' },
  ];
  for (const memberCount of [1, 2, 3]) {
    const formValues = {
      'member-count': String(memberCount),
      'leader-name': '  Chef   Nom  ',
      'leader-email': expectedMembers[0].email,
      'leader-phone': '0812345678',
      'member-two-name': '  Deuxième   Nom ',
      'member-two-email': expectedMembers[1].email,
      'member-three-name': '\tTroisième  Nom\t',
      'member-three-email': expectedMembers[2].email,
    };
    const app = setup({ formValues });
    const count = app.element('#member-count');
    count.value = String(memberCount);
    count.listeners.change();
    assert.equal(app.element('#member-two-fields').hidden, memberCount < 2);
    assert.equal(app.element('#member-three-fields').hidden, memberCount < 3);

    await app.element('#group-form').listeners.submit({ preventDefault() {} });
    assert.deepEqual(JSON.parse(JSON.stringify(app.createdMembers)), expectedMembers.slice(0, memberCount));
  }
});

test('a whitespace-only full name is rejected before contacting the service', async () => {
  const app = setup({
    formValues: {
      'member-count': '1',
      'leader-name': '   ',
      'leader-email': 'chef@example.invalid',
      'leader-phone': '0812345678',
    },
  });
  app.element('#member-count').value = '1';

  await app.element('#group-form').listeners.submit({ preventDefault() {} });

  assert.equal(app.rpcCalls.includes('creer_groupe'), false);
  assert.match(app.element('#message-text').textContent, /entre 3 et 100 caractères/);
});
