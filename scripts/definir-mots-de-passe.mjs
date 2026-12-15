import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPABASE_URL } from '../js/config.js';

const accounts = [
  { name: 'Phriphrii', email: 'phriphrii@groupes-ia.invalid' },
  { name: 'Prof Mamba', email: 'prof.mamba@groupes-ia.invalid' },
];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function motDePasseValide(password) {
  return typeof password === 'string' && [...password].length >= 6 && Buffer.byteLength(password, 'utf8') <= 72;
}

export async function definirMotsDePasse({ trouverUtilisateur, demanderMotDePasse, definirMotDePasse, marquerActif }) {
  const users = [];
  for (const account of accounts) {
    const user = await trouverUtilisateur(account.email);
    if (!user || !uuidPattern.test(user.id)) {
      throw new Error(`Le compte ${account.name} est introuvable. Aucun mot de passe ne sera modifié.`);
    }
    users.push({ account, user });
  }

  const passwords = [];
  for (const { account } of users) {
    let password;
    for (let attempt = 1; ; attempt += 1) {
      password = await demanderMotDePasse(account.name);
      if (motDePasseValide(password)) break;
      if (attempt === 3) {
        throw new Error(`Mot de passe de ${account.name} refusé 3 fois. Aucun mot de passe ne sera modifié.`);
      }
      console.log('Trop court ou trop long : au moins 6 caractères, au plus 72 octets. Essayez encore.');
    }
    passwords.push(password);
  }

  for (const [index, { account, user }] of users.entries()) {
    await definirMotDePasse(user.id, passwords[index]);
    await marquerActif(user.id);
    console.log(`Mot de passe défini pour ${account.name}.`);
  }
}

function demanderMotDePasse(nom) {
  return new Promise((resolvePassword, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('Lancez la commande dans un terminal interactif.'));
      return;
    }
    process.stdout.write(`Mot de passe pour ${nom} (saisie masquée) : `);
    let value = '';
    const finish = (error, result) => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.off('data', onData);
      process.stdout.write('\n');
      if (error) reject(error);
      else resolvePassword(result);
    };
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') return finish(null, value);
        if (char === '\u0003') return finish(new Error('Configuration annulée.'));
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
    };
    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.resume();
    process.stdin.on('data', onData);
  });
}

const supabaseScript = join(process.env.APPDATA || '', 'npm', 'node_modules', 'supabase', 'dist', 'supabase.js');

function runCli(args) {
  const result = process.platform === 'win32'
    ? spawnSync(process.execPath, [supabaseScript, ...args], { encoding: 'utf8', windowsHide: true })
    : spawnSync('supabase', args, { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error('Impossible de lire la configuration du projet. Vérifiez que la commande Supabase est installée et connectée.');
  }
  return result.stdout;
}

function getServiceKey(project) {
  const keys = JSON.parse(runCli(['projects', 'api-keys', `--remote=${project}`, '--reveal', '--output', 'json']));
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
  const project = match[1];
  const key = getServiceKey(project);

  const request = async (path, { method = 'GET', body } = {}) => {
    const response = await fetch(new URL(path, base), {
      method,
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`Le service a refusé la configuration (HTTP ${response.status}).`);
    return response.json();
  };

  await definirMotsDePasse({
    trouverUtilisateur: async (email) => {
      const data = await request('/auth/v1/admin/users?per_page=1000');
      return data.users?.find((user) => user.email === email);
    },
    demanderMotDePasse,
    definirMotDePasse: (id, password) => request(`/auth/v1/admin/users/${id}`, { method: 'PUT', body: { password } }),
    marquerActif: (id) => {
      const sql = `update public.admins set activation_requise = false, mot_de_passe_initial_hash = null where user_id = '${id}'`;
      runCli(['db', 'query', `--remote=${project}`, '--yes', '--output', 'json', sql]);
    },
  });
  console.log('Configuration terminée. Connectez-vous à la page de gestion avec ces mots de passe.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Configuration impossible : ${error.message}`);
    process.exitCode = 1;
  });
}
