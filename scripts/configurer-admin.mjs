import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPABASE_URL } from '../js/config.js';

const accounts = [
  { name: 'Phriphrii', role: 'developpeur', email: 'phriphrii@groupes-ia.invalid' },
  { name: 'Prof Mamba', role: 'professeur', email: 'prof.mamba@groupes-ia.invalid' },
];
const adminPage = 'https://inscription-ia.netlify.app/gestion-8a4a1079d2c5b73909a8ce2fe87772f4.html';

export async function createInitialLinks(admins, request, showLink) {
  if (!Array.isArray(admins) || admins.length !== accounts.length) {
    throw new Error('La liste des administrateurs est inattendue. Aucune activation ne sera lancée.');
  }

  const pending = [];
  for (const account of accounts) {
    const matches = admins.filter((admin) => admin.role === account.role);
    if (matches.length !== 1 || typeof matches[0].activation_requise !== 'boolean') {
      throw new Error(`Le compte ${account.name} est invalide. Aucune activation ne sera lancée.`);
    }
    const admin = matches[0];
    if (!admin.activation_requise) continue;
    if (admin.activation_par_lien !== true || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(admin.user_id)) {
      throw new Error(`Le compte ${account.name} n'est pas prêt pour cette activation.`);
    }
    const user = await request(`/auth/v1/admin/users/${admin.user_id}`);
    if (!user || user.email !== account.email) {
      throw new Error(`L'identité du compte ${account.name} ne correspond pas à la configuration attendue.`);
    }
    pending.push(account);
  }

  for (const account of pending) {
    const result = await request('/auth/v1/admin/generate_link', {
      type: 'magiclink',
      email: account.email,
    });
    if (typeof result.hashed_token !== 'string' || result.hashed_token.length < 32) {
      throw new Error(`La création du lien pour ${account.name} a échoué.`);
    }
    const link = new URL(adminPage);
    link.hash = new URLSearchParams({ activation: result.hashed_token }).toString();
    showLink(account.name, link.href);
  }
  return pending.length;
}

function runCli(args) {
  if (args.some((arg) => /["\r\n&|<>^%]/.test(arg))) {
    throw new Error('La configuration de la commande est invalide.');
  }
  const command = `supabase.cmd ${args.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(' ')}`;
  const result = process.platform === 'win32'
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], { encoding: 'utf8', windowsHide: true })
    : spawnSync('supabase', args, { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error('Impossible de lire la configuration du projet. Vérifiez que la commande Supabase est installée et connectée.');
  }

  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error('La configuration du projet reçue est invalide.');
  }
}

function getServiceKey(project) {
  const keys = runCli(['projects', 'api-keys', `--remote=${project}`, '--reveal', '--output', 'json']);
  const key = Array.isArray(keys) && keys.find((item) => item.name === 'service_role')?.api_key;
  if (typeof key !== 'string' || !key.startsWith('eyJ')) {
    throw new Error('La clé nécessaire est indisponible. Vérifiez les droits sur le projet.');
  }
  return key;
}

async function main() {
  const base = new URL(SUPABASE_URL);
  const match = base.hostname.match(/^([a-z]{20})\.supabase\.co$/);
  if (base.protocol !== 'https:' || !match || base.pathname !== '/' || base.username || base.password || base.port || base.search || base.hash) {
    throw new Error('La configuration du serveur est invalide.');
  }
  const query = 'select user_id, role, activation_requise, activation_par_lien from public.admins order by role';
  const result = runCli(['db', 'query', `--remote=${match[1]}`, '--read-only', '--output', 'json', query]);
  let key;
  const request = async (path, body) => {
    if (!key) key = getServiceKey(match[1]);
    const response = await fetch(new URL(path, base), {
      method: body ? 'POST' : 'GET',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`Le service a refusé la configuration (HTTP ${response.status}).`);
    return response.json();
  };

  console.log('Ces liens sont personnels et temporaires. Ne les partagez pas.');
  const count = await createInitialLinks(result.rows, request, (name, link) => {
    console.log(`\n${name} :\n${link}`);
  });
  if (count === 0) console.log('Les deux comptes sont déjà configurés.');
  else console.log('\nOuvrez chaque lien rapidement pour définir le mot de passe correspondant.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Configuration impossible : ${error.message}`);
    process.exitCode = 1;
  });
}
