import { supabase, PRESENCE_SHARDS, presenceChannelName } from './supabase.js';

const SESSION_KEY = 'tp_ia_session';
const REALTIME_ERROR = 'La mise à jour en direct est indisponible. Vérifiez votre connexion.';
const screens = {
  group: document.querySelector('#screen-group'),
  subjects: document.querySelector('#screen-subjects'),
  confirmed: document.querySelector('#screen-confirmed'),
};
const messageBox = document.querySelector('#message');
const messageText = document.querySelector('#message-text');
const retryButton = document.querySelector('#retry-button');
const groupForm = document.querySelector('#group-form');
const subjectsList = document.querySelector('#subjects-list');
const subjectDialog = document.querySelector('#subject-dialog');
const confirmSubjectButton = document.querySelector('#confirm-subject-button');
const cancelSubjectButton = document.querySelector('#cancel-subject-button');

let session = null;
let group = null;
let subjects = [];
let selectedSubject = null;
let busy = false;
let refreshInFlight = null;
let realtimeRetry = null;
let realtimeConnected = false;
let realtimeFailed = false;
let subjectsChannel = null;

const errorMessages = {
  ACCES_REFUSE: 'Session invalide. Contactez le professeur si vous avez perdu votre session.',
  EMAIL_INVALIDE: "Une adresse email n'est pas valide.",
  GROUPE_DEJA_CONFIRME: 'Votre inscription est déjà confirmée.',
  GROUPE_INCOMPLET: "Le nombre d'étudiants de votre inscription est invalide. Contactez le professeur.",
  NOMS_IDENTIQUES: 'Les noms complets et les adresses email doivent être différents.',
  NOMS_INVALIDES: 'Vérifiez que chaque nom complet contient entre 3 et 100 caractères.',
  SUJET_INDISPONIBLE: 'Ce sujet vient d’être choisi par un autre groupe. Choisissez-en un autre.',
  SUJET_INTROUVABLE: "Ce sujet n'est plus disponible. Actualisez la liste.",
  TELEPHONE_INVALIDE: 'Le numéro de téléphone du chef doit contenir 9 à 15 chiffres.',
};

function showMessage(message, { retry = false } = {}) {
  if (!message && realtimeFailed && session) {
    message = REALTIME_ERROR;
    retry = true;
  }
  messageText.textContent = message;
  messageBox.hidden = !message;
  retryButton.hidden = !retry;
}

function getErrorCode(error) {
  const message = error?.message ?? '';
  const match = message.match(/(?:^|[\s:])([A-Z][A-Z_]+)(?::|$)/);
  return match?.[1] ?? '';
}

function translateError(error) {
  const code = getErrorCode(error);
  if (code === 'ETUDIANT_DEJA_INSCRIT') {
    const name = error.message.split(':').slice(1).join(':').trim();
    return name
      ? `${name} est déjà inscrit dans un groupe. Contactez le professeur.`
      : 'Un membre est déjà inscrit dans un groupe. Contactez le professeur.';
  }
  if (code === 'EMAIL_DEJA_UTILISE') {
    const email = error.message.split(':').slice(1).join(':').trim();
    return email
      ? `L'adresse ${email} est déjà utilisée par un autre étudiant.`
      : "Une adresse email est déjà utilisée par un autre étudiant.";
  }
  if (errorMessages[code]) return errorMessages[code];
  return 'Une erreur est survenue. Vérifiez votre connexion et réessayez.';
}

function normalizeFullName(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim();
}

function isValidFullName(name) {
  const length = Array.from(name).length;
  return length >= 3 && length <= 100;
}

async function callRpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}

function setScreen(name, { updateHistory = true } = {}) {
  for (const [screenName, element] of Object.entries(screens)) {
    element.hidden = screenName !== name;
  }

  const progressName = name === 'group' ? 'group' : name === 'subjects' ? 'subject' : 'confirmation';
  document.querySelectorAll('[data-progress]').forEach((item) => {
    if (item.dataset.progress === progressName) {
      item.setAttribute('aria-current', 'step');
    } else {
      item.removeAttribute('aria-current');
    }
  });

  if (updateHistory) {
    history.pushState({ studentApp: true, screen: name }, '', location.href);
  } else {
    history.replaceState({ studentApp: true, screen: name }, '', location.href);
  }
}

function setSession(value) {
  session = value;
  localStorage.setItem(SESSION_KEY, JSON.stringify(value));
}

function clearSession() {
  closeSubjectDialog();
  stopSubjectSubscription();
  localStorage.removeItem(SESSION_KEY);
  session = null;
  group = null;
}

function readSession() {
  try {
    const value = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null');
    if (
      value &&
      typeof value.code === 'string' &&
      typeof value.jeton === 'string' &&
      value.code.length > 0 &&
      value.jeton.length > 0
    ) {
      return value;
    }
  } catch {
    localStorage.removeItem(SESSION_KEY);
  }
  return null;
}

function addText(parent, tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  parent.append(element);
  return element;
}

function formatGroupNumber(number) {
  return String(number).padStart(3, '0');
}

function displayGroupSummary() {
  const summary = document.querySelector('#group-summary');
  const isSolo = group.membres.length === 1;
  const label = isSolo ? 'Étudiant' : 'Groupe';
  summary.textContent = `${label} ${formatGroupNumber(group.numero)} · ${group.membres.map((member) => member.nom).join(', ')}`;
  document.querySelector('#pending-reservation-owner').textContent = isSolo ? 'Votre inscription' : 'Votre groupe';
  document.querySelector('#subject-reservation-owner').textContent = isSolo ? 'votre inscription' : 'votre groupe';
}

function makeSubjectCard(subject, onChoose) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'subject-card';

  const details = document.createElement('span');
  const title = addText(details, 'span', 'subject-title', subject.titre);
  title.setAttribute('aria-hidden', 'true');
  button.append(details);
  addText(button, 'span', 'availability', 'Choisir ce sujet');
  button.addEventListener('click', () => onChoose(subject));
  button.setAttribute('aria-label', `Choisir le sujet ${subject.titre}`);
  return button;
}

async function loadSubjects() {
  const { data, error } = await supabase
    .from('sujets')
    .select('id, titre, etat')
    .eq('etat', 'disponible')
    .order('titre');

  if (error) throw error;
  subjects = data ?? [];
}

function renderSubjectLists() {
  subjectsList.replaceChildren();
  const availableSubjects = subjects.filter((subject) => subject.etat === 'disponible');
  document.querySelector('#subjects-empty').hidden = availableSubjects.length !== 0;

  for (const subject of availableSubjects) {
    subjectsList.append(makeSubjectCard(subject, chooseSubject));
  }
}

function renderMemberList(container, members) {
  const list = document.createElement('ul');
  list.className = 'member-list';
  for (const member of members) {
    const item = document.createElement('li');
    addText(item, 'span', 'member-name', member.nom);
    if (members.length === 1) addText(item, 'span', 'role-badge', 'Étudiant');
    else if (member.role === 'chef') addText(item, 'span', 'role-badge is-leader', 'Chef');
    list.append(item);
  }
  container.append(list);
}

function renderConfirmedSummary() {
  const container = document.querySelector('#confirmed-summary');
  container.replaceChildren();

  const groupNumber = document.createElement('div');
  groupNumber.className = 'confirmed-group';
  const isSolo = group.membres.length === 1;
  addText(groupNumber, 'span', 'confirmed-group-label', isSolo ? 'Étudiant' : 'Groupe');
  addText(groupNumber, 'strong', 'confirmed-group-number', formatGroupNumber(group.numero));
  container.append(groupNumber);

  const topicBlock = document.createElement('div');
  topicBlock.className = 'confirmed-topic';
  addText(topicBlock, 'h3', '', 'Sujet attribué');
  addText(topicBlock, 'p', '', group.reservation.sujet);
  container.append(topicBlock);

  addText(container, 'h3', 'confirmed-members-heading', isSolo ? 'Vos informations' : 'Membres du groupe');
  renderMemberList(container, group.membres);
}

function routeFromGroup({ updateHistory = true } = {}) {
  if (group?.reservation?.statut === 'confirme') {
    closeSubjectDialog();
    renderConfirmedSummary();
    localStorage.removeItem(SESSION_KEY);
    session = null;
    stopSubjectSubscription();
    setScreen('confirmed', { updateHistory });
  } else {
    setScreen('subjects', { updateHistory });
  }
}

async function refreshGroup({ updateHistory = true } = {}) {
  if (refreshInFlight) {
    await refreshInFlight;
    return refreshGroup({ updateHistory });
  }
  if (!session) return;
  const activeSession = session;
  let releaseRefresh;
  refreshInFlight = new Promise((resolve) => {
    releaseRefresh = resolve;
  });
  try {
    const result = await callRpc('etat_groupe', {
      p_code: activeSession.code,
      p_jeton: activeSession.jeton,
    });
    if (session !== activeSession) return;
    group = result;
    displayGroupSummary();
    if (group?.reservation?.statut !== 'confirme') {
      await loadSubjects();
      if (session !== activeSession) return;
      renderSubjectLists();
    }
    routeFromGroup({ updateHistory });
    showMessage('');
  } catch (error) {
    if (session !== activeSession) return;
    if (getErrorCode(error) === 'ACCES_REFUSE') {
      clearSession();
      setScreen('group', { updateHistory });
      showMessage(errorMessages.ACCES_REFUSE);
    } else {
      showMessage('Impossible de joindre le service. Vérifiez votre connexion puis réessayez.', { retry: true });
    }
  } finally {
    refreshInFlight = null;
    releaseRefresh();
  }
}

async function restoreFromServer({ updateHistory = false } = {}) {
  if (!session) {
    setScreen('group', { updateHistory });
    return;
  }
  await refreshGroup({ updateHistory });
}

async function runAction(button, loadingText, action) {
  if (busy) return;
  busy = true;
  const previousText = button.textContent;
  button.disabled = true;
  button.textContent = loadingText;
  showMessage('');
  try {
    await action();
  } catch (error) {
    showMessage(translateError(error));
    if (getErrorCode(error) === 'ACCES_REFUSE') {
      clearSession();
      setScreen('group');
      showMessage(errorMessages.ACCES_REFUSE);
    }
    if (button === confirmSubjectButton) messageBox.scrollIntoView({ block: 'center' });
  } finally {
    button.disabled = false;
    button.textContent = previousText;
    busy = false;
  }
}

function closeSubjectDialog() {
  selectedSubject = null;
  if (subjectDialog.open) subjectDialog.close();
}

function chooseSubject(subject) {
  if (busy || subjectDialog.open) return;
  selectedSubject = subject;
  document.querySelector('#subject-dialog-subject').textContent = subject.titre;
  showMessage('');
  subjectDialog.showModal();
}

cancelSubjectButton.addEventListener('click', () => {
  if (!busy) closeSubjectDialog();
});

subjectDialog.addEventListener('cancel', (event) => {
  if (busy) {
    event.preventDefault();
  } else {
    selectedSubject = null;
  }
});

confirmSubjectButton.addEventListener('click', () => {
  if (busy || !subjectDialog.open || !selectedSubject || !session) return;
  const subject = selectedSubject;
  cancelSubjectButton.disabled = true;
  void runAction(confirmSubjectButton, 'Confirmation…', async () => {
    try {
      await callRpc('confirmer_sujet', {
        p_code: session.code,
        p_jeton: session.jeton,
        p_sujet_id: subject.id,
      });
    } catch (error) {
      closeSubjectDialog();
      if (['SUJET_INDISPONIBLE', 'SUJET_INTROUVABLE'].includes(getErrorCode(error))) {
        await refreshGroup();
      }
      throw error;
    }
    await refreshGroup();
    closeSubjectDialog();
  }).finally(() => {
    cancelSubjectButton.disabled = false;
  });
});

groupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const memberCount = Number(memberCountSelect.value);
  if (![1, 2, 3].includes(memberCount)) {
    showMessage('Choisissez d’abord si vous êtes seul, à deux ou à trois.');
    memberCountSelect.focus();
    return;
  }
  if (!groupForm.reportValidity() || busy) return;

  const values = new FormData(groupForm);
  const members = [
    { nom: normalizeFullName(values.get('leader-name')), email: values.get('leader-email') },
  ];
  if (memberCount >= 2) {
    members.push({ nom: normalizeFullName(values.get('member-two-name')), email: values.get('member-two-email') });
  }
  if (memberCount === 3) {
    members.push({ nom: normalizeFullName(values.get('member-three-name')), email: values.get('member-three-email') });
  }
  if (!members.every(({ nom }) => isValidFullName(nom))) {
    showMessage(errorMessages.NOMS_INVALIDES);
    return;
  }

  const button = document.querySelector('#create-group-button');
  await runAction(button, 'Inscription…', async () => {
    const result = await callRpc('creer_groupe', {
      p_membres: members,
      p_telephone_chef: values.get('leader-phone'),
    });
    setSession({ code: result.code, jeton: result.jeton });
    subscribeToSubjects();
    groupForm.reset();
    await refreshGroup();
  });
});

document.querySelector('#download-summary-button').addEventListener('click', () => {
  const isSolo = group.membres.length === 1;
  const label = isSolo ? 'Étudiant' : 'Groupe';
  const lines = [
    'Inscription aux TP d’IA',
    `${label} ${formatGroupNumber(group.numero)}`,
    '',
    `Sujet attribué : ${group.reservation.sujet}`,
    '',
    ...group.membres.map((member, index) => `${index + 1}. ${member.nom}${member.role === 'chef' && !isSolo ? ' (chef)' : ''}`),
  ];
  const url = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${isSolo ? 'etudiant' : 'groupe'}-${formatGroupNumber(group.numero)}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

retryButton.addEventListener('click', () => void restoreFromServer({ updateHistory: false }));

window.addEventListener('popstate', () => {
  void restoreFromServer({ updateHistory: false });
});

window.addEventListener('beforeunload', (event) => {
  if (session && group?.reservation?.statut !== 'confirme') {
    event.preventDefault();
    event.returnValue = '';
  }
});

window.addEventListener('storage', (event) => {
  if (event.key === SESSION_KEY && !event.newValue) {
    clearSession();
    setScreen('group', { updateHistory: false });
  }
});

function subscribeToSubjects() {
  if (subjectsChannel) return;
  const channel = supabase.channel('sujets');
  subjectsChannel = channel;
  channel
    .on('postgres_changes', { event: '*', schema: 'public', table: 'sujets' }, (payload) => {
      if (subjectsChannel !== channel) return;
      const subject = payload.eventType === 'DELETE' ? payload.old : payload.new;
      subjects = subjects.filter((item) => item.id !== subject.id);
      if (payload.eventType !== 'DELETE' && subject.etat === 'disponible') {
        subjects.push(subject);
        subjects.sort((a, b) => a.titre.localeCompare(b.titre, 'fr'));
      }
      renderSubjectLists();

      if (!busy && group?.reservation?.sujet_id === subject.id) {
        void refreshGroup({ updateHistory: false });
      }
    })
    .subscribe((status) => {
      if (subjectsChannel !== channel) return;
      if (status === 'SUBSCRIBED') {
        realtimeConnected = true;
        realtimeFailed = false;
        clearTimeout(realtimeRetry);
        realtimeRetry = null;
        if (messageText.textContent === REALTIME_ERROR) showMessage('');
        if (session && !busy) {
          void refreshGroup({ updateHistory: false });
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        realtimeConnected = false;
        realtimeFailed = true;
        showMessage(REALTIME_ERROR, { retry: true });
        scheduleRealtimeFallback();
      }
    });
}

function stopSubjectSubscription() {
  const channel = subjectsChannel;
  subjectsChannel = null;
  realtimeConnected = false;
  realtimeFailed = false;
  clearTimeout(realtimeRetry);
  realtimeRetry = null;
  if (channel) {
    void supabase.removeChannel(channel).then((result) => {
      if (result !== 'ok') console.warn('Fermeture de la mise à jour en direct impossible :', result);
    }).catch((error) => console.warn('Fermeture de la mise à jour en direct impossible :', error));
  }
}

function scheduleRealtimeFallback() {
  if (!subjectsChannel || realtimeConnected || realtimeRetry !== null) return;
  realtimeRetry = setTimeout(async () => {
    realtimeRetry = null;
    if (document.visibilityState === 'visible' && session && !busy) {
      await refreshGroup({ updateHistory: false });
    }
    scheduleRealtimeFallback();
  }, 30000 + Math.random() * 15000);
}

function sharePresence() {
  const shard = Math.floor(Math.random() * PRESENCE_SHARDS);
  setTimeout(() => {
    const channel = supabase.channel(presenceChannelName(shard));
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel.track({}).then((result) => {
          if (result !== 'ok') console.warn('Présence étudiante indisponible :', result);
        }).catch((error) => console.warn('Présence étudiante indisponible :', error));
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        console.warn('Présence étudiante indisponible :', status);
      }
    });
  }, Math.random() * 20000);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && session && !busy) {
    void refreshGroup({ updateHistory: false });
  }
});

const memberCountSelect = document.querySelector('#member-count');
memberCountSelect.addEventListener('change', () => {
  const count = Number(memberCountSelect.value);
  const secondFields = document.querySelector('#member-two-fields');
  const thirdFields = document.querySelector('#member-three-fields');
  secondFields.hidden = count < 2;
  secondFields.disabled = count < 2;
  thirdFields.hidden = count < 3;
  thirdFields.disabled = count < 3;
  document.querySelector('#leader-legend').textContent = count === 1 ? 'Vos informations' : 'Chef de groupe';
});

async function initialize() {
  sharePresence();
  session = readSession();
  if (!session) {
    setScreen('group', { updateHistory: false });
    return;
  }
  subscribeToSubjects();
  await restoreFromServer({ updateHistory: false });
}

void initialize();
