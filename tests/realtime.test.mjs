import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('a Realtime outage remains visible until the subscription reconnects', async () => {
  const elements = new Map();
  const timers = new Map();
  let nextTimer = 0;
  let channel;
  let reads = 0;
  const element = (selector) => {
    if (!elements.has(selector)) {
      elements.set(selector, {
        hidden: false,
        textContent: '',
        listeners: {},
        addEventListener(event, handler) { this.listeners[event] = handler; },
        replaceChildren() {},
      });
    }
    return elements.get(selector);
  };
  const supabase = {
    channel() {
      channel = {
        on() { return this; },
        subscribe(callback) { this.status = callback; return this; },
      };
      return channel;
    },
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        async order() { return { data: [], error: null }; },
      };
    },
    async rpc() {
      reads += 1;
      return { data: { numero: 1, membres: [], reservation: null }, error: null };
    },
    async removeChannel() { return 'ok'; },
  };
  const document = {
    visibilityState: 'visible',
    querySelector: element,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const localStorage = {
    getItem: () => JSON.stringify({ code: 'TEST', jeton: 'test' }),
    removeItem() {},
  };
  const source = readFileSync(new URL('../js/etudiant.js', import.meta.url), 'utf8');
  const importLine = "import { supabase, PRESENCE_SHARDS, presenceChannelName } from './supabase.js';";
  assert.ok(source.includes(importLine));
  runInNewContext(source.replace(importLine, ''), {
    supabase,
    PRESENCE_SHARDS: 16,
    presenceChannelName: (shard) => `presence-${shard}`,
    document,
    localStorage,
    window: { addEventListener() {} },
    history: { replaceState() {}, pushState() {} },
    location: { href: 'http://localhost/' },
    setTimeout(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  await flush();
  channel.status('SUBSCRIBED');
  await flush();
  channel.status('CHANNEL_ERROR');
  assert.match(element('#message-text').textContent, /mise à jour en direct est indisponible/);

  element('#retry-button').listeners.click();
  await flush();
  assert.match(element('#message-text').textContent, /mise à jour en direct est indisponible/);
  assert.equal(element('#retry-button').hidden, false);

  element('#change-subject-button').listeners.click();
  assert.match(element('#message-text').textContent, /mise à jour en direct est indisponible/);
  const fallback = [...timers.values()].find((timer) => timer.delay >= 30000);
  assert.ok(fallback);
  const previousReads = reads;
  await fallback.callback();
  assert.ok(reads > previousReads);
  assert.match(element('#message-text').textContent, /mise à jour en direct est indisponible/);

  channel.status('SUBSCRIBED');
  await flush();
  assert.equal(element('#message').hidden, true);
  assert.equal(element('#retry-button').hidden, true);
});
