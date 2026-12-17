import { supabase } from './supabase.js';

const $ = (selector) => document.querySelector(selector);
const screens = { search: $('#screen-search'), result: $('#screen-result') };
const messageBox = $('#message');
const messageText = $('#message-text');
const searchForm = $('#search-form');
const searchInput = $('#search-input');
const searchResults = $('#search-results');
const subjectsList = $('#subjects-list');
const subjectDialog = $('#subject-dialog');
const confirmButton = $('#confirm-subject-button');
const cancelButton = $('#cancel-subject-button');

const errorMessages = {
  ACCES_REFUSE: 'Inscription introuvable. Refaites la recherche.',
  EMAIL_INCORRECT: "Cette adresse email ne correspond à aucun membre de l'inscription.",
  GROUPE_DEJA_CONFIRME: 'Ce groupe a déjà confirmé un sujet.',
  GROUPE_INCOMPLET: "Le nombre d'étudiants de cette inscription est invalide. Contactez le professeur.",
  SUJET_INDISPONIBLE: 'Ce sujet vient d’être choisi par un autre groupe. Choisissez-en un autre.',
  SUJET_INTROUVABLE: "Ce sujet n'est plus disponible. Choisissez-en un autre.",
};

let current = null;
let selectedSubject = null;
let busy = false;

function showMessage(text) {
  messageText.textContent = text;
  messageBox.hidden = !text;
}

function errorText(error) {
  const code = (error?.message ?? '').match(/(?:^|[\s:])([A-Z][A-Z_]+)(?::|$)/)?.[1] ?? '';
  return errorMessages[code] ?? 'Une erreur est survenue. Vérifiez votre connexion et réessayez.';
}

function addText(parent, tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  parent.append(element);
  return element;
}

const formatNumber = (number) => String(number).padStart(3, '0');
const isSolo = (inscription) => inscription.membres.length === 1;
const ownerLabel = (inscription) => (isSolo(inscription) ? 'Étudiant' : 'Groupe');

function showScreen(name) {
  for (const [key, element] of Object.entries(screens)) element.hidden = key !== name;
}

function renderMembers(container, inscription) {
  const list = document.createElement('ul');
  list.className = 'member-list';
  for (const member of inscription.membres) {
    const item = document.createElement('li');
    addText(item, 'span', 'member-name', member.nom);
    if (isSolo(inscription)) addText(item, 'span', 'role-badge', 'Étudiant');
    else if (member.role === 'chef') addText(item, 'span', 'role-badge is-leader', 'Chef');
    list.append(item);
  }
  container.append(list);
}

function renderResults(items) {
  searchResults.replaceChildren();
  $('#search-empty').hidden = items.length !== 0;
  for (const inscription of items) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'subject-card';
    const details = document.createElement('span');
    addText(details, 'span', 'subject-title', `${ownerLabel(inscription)} ${formatNumber(inscription.numero)}`);
    addText(details, 'span', 'field-help', inscription.membres.map((member) => member.nom).join(', '));
    button.append(details);
    addText(button, 'span', 'availability', inscription.sujet ? 'Confirmé' : 'Non confirmé');
    button.addEventListener('click', () => openInscription(inscription));
    searchResults.append(button);
  }
}

function renderResult() {
  const summary = $('#result-summary');
  summary.replaceChildren();

  const number = document.createElement('div');
  number.className = 'confirmed-group';
  addText(number, 'span', 'confirmed-group-label', ownerLabel(current));
  addText(number, 'strong', 'confirmed-group-number', formatNumber(current.numero));
  summary.append(number);

  if (current.sujet) {
    const topic = document.createElement('div');
    topic.className = 'confirmed-topic';
    addText(topic, 'h3', '', 'Sujet attribué');
    addText(topic, 'p', '', current.sujet);
    summary.append(topic);
  }

  addText(summary, 'h3', 'confirmed-members-heading', isSolo(current) ? 'Informations' : 'Membres du groupe');
  renderMembers(summary, current);

  $('#result-title').textContent = current.sujet ? 'Inscription confirmée' : 'Inscription non confirmée';
  $('#result-confirmed').hidden = !current.sujet;
  $('#result-pending').hidden = Boolean(current.sujet);
  $('#pending-owner').textContent = isSolo(current) ? 'Votre inscription' : 'Votre groupe';
  $('#subject-owner').textContent = isSolo(current) ? 'votre inscription' : 'votre groupe';
}

async function loadSubjects() {
  const { data, error } = await supabase
    .from('sujets')
    .select('id, titre')
    .eq('etat', 'disponible')
    .order('titre');
  if (error) throw error;
  subjectsList.replaceChildren();
  $('#subjects-empty').hidden = data.length !== 0;
  for (const subject of data) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'subject-card';
    const details = document.createElement('span');
    addText(details, 'span', 'subject-title', subject.titre).setAttribute('aria-hidden', 'true');
    button.append(details);
    addText(button, 'span', 'availability', 'Choisir ce sujet');
    button.setAttribute('aria-label', `Choisir le sujet ${subject.titre}`);
    button.addEventListener('click', () => chooseSubject(subject));
    subjectsList.append(button);
  }
}

async function openInscription(inscription) {
  current = inscription;
  showMessage('');
  renderResult();
  showScreen('result');
  window.scrollTo({ top: 0 });
  if (!current.sujet) {
    try {
      await loadSubjects();
    } catch (error) {
      showMessage(errorText(error));
    }
  }
}

function closeDialog() {
  selectedSubject = null;
  if (subjectDialog.open) subjectDialog.close();
}

function chooseSubject(subject) {
  if (busy || subjectDialog.open) return;
  selectedSubject = subject;
  $('#confirm-email').value = '';
  $('#dialog-error').hidden = true;
  $('#subject-dialog-subject').textContent = subject.titre;
  showMessage('');
  subjectDialog.showModal();
}

searchForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const term = searchInput.value.replace(/\s+/gu, ' ').trim();
  if (Array.from(term).length < 2) {
    showMessage('Saisissez au moins 2 caractères.');
    return;
  }
  busy = true;
  showMessage('');
  try {
    const { data, error } = await supabase.rpc('rechercher_inscription', { p_terme: term });
    if (error) throw error;
    renderResults(data ?? []);
  } catch (error) {
    showMessage(errorText(error));
  } finally {
    busy = false;
  }
});

$('#back-button').addEventListener('click', () => {
  current = null;
  showMessage('');
  showScreen('search');
  searchInput.focus();
});

cancelButton.addEventListener('click', () => {
  if (!busy) closeDialog();
});

subjectDialog.addEventListener('cancel', (event) => {
  if (busy) event.preventDefault();
  else selectedSubject = null;
});

confirmButton.addEventListener('click', async () => {
  if (busy || !selectedSubject || !current) return;
  const emailInput = $('#confirm-email');
  if (!emailInput.reportValidity()) return;
  $('#dialog-error').hidden = true;
  busy = true;
  confirmButton.disabled = true;
  cancelButton.disabled = true;
  const label = confirmButton.textContent;
  confirmButton.textContent = 'Confirmation…';
  try {
    const { data, error } = await supabase.rpc('confirmer_sujet_inscription', {
      p_numero: current.numero,
      p_sujet_id: selectedSubject.id,
      p_email: emailInput.value,
    });
    if (error) throw error;
    current = data;
    closeDialog();
    renderResult();
    window.scrollTo({ top: 0 });
  } catch (error) {
    const wrongEmail = /EMAIL_INCORRECT/.test(error?.message ?? '');
    if (wrongEmail) {
      busy = false;
      $('#dialog-error').textContent = errorText(error);
      $('#dialog-error').hidden = false;
      emailInput.focus();
      confirmButton.disabled = false;
      cancelButton.disabled = false;
      confirmButton.textContent = label;
      return;
    }
    closeDialog();
    showMessage(errorText(error));
    try {
      await loadSubjects();
    } catch { /* la liste sera rechargée à la prochaine ouverture */ }
  } finally {
    confirmButton.disabled = false;
    cancelButton.disabled = false;
    confirmButton.textContent = label;
    busy = false;
  }
});

$('#download-summary-button').addEventListener('click', () => {
  const solo = isSolo(current);
  const lines = [
    'Inscription aux TP d’IA',
    `${ownerLabel(current)} ${formatNumber(current.numero)}`,
    '',
    `Sujet attribué : ${current.sujet}`,
    '',
    ...current.membres.map((member, index) => `${index + 1}. ${member.nom}${member.role === 'chef' && !solo ? ' (chef)' : ''}`),
  ];
  const url = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${solo ? 'etudiant' : 'groupe'}-${formatNumber(current.numero)}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
