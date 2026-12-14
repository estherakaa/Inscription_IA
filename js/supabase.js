import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config.js';

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error('La configuration Supabase est incomplète.');
}
if (typeof globalThis.supabase?.createClient !== 'function') {
  throw new Error('Le client Supabase local est indisponible.');
}

export const supabase = globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
export const PRESENCE_SHARDS = 16;
export const presenceChannelName = (shard) => `presence-etudiants-${shard}`;
