import { supabase, PRESENCE_SHARDS, presenceChannelName } from './supabase.js';
import { downloadXlsx, formatGroupNumber, groupsXlsx, studentsXlsx } from './export.js';
import { changePassword } from './password.js';

const $ = (selector) => document.querySelector(selector);
const loginScreen = $('#login-screen');
const activationScreen = $('#activation-screen');
const dashboard = $('#dashboard');
const messageBox = $('#admin-message');
const messageText = $('#admin-message-text');
const groupsList = $('#groups-list');
const subjectsList = $('#subjects-admin-list');
const editor = $('#group-editor');
const editorBody = $('#group-editor-body');
const editorTitle = $('#group-editor-title');
const editorFeedback = $('#group-editor-feedback');
const editorFeedbackText = $('#group-editor-feedback-text');

let authorized = false;
let authGeneration = 0;
let busy = false;
let data = { groups: [], subjects: [] };
let developer = false;
let presenceChannels = [];
let initialActivation = false;
let editingGroupId = null;
const expandedGroupIds = new Set();

const errors = {
  ACCES_REFUSE: 'Accès réservé aux administrateurs.',
  AUCUNE_RESERVATION: "Ce groupe n'a pas de sujet à libérer.",
  CHEF_A_REMPLACER: "Désignez d'abord un autre chef.",
  DONNEES_DEJA_UTILISEES: 'Un nom complet ou une adresse email est déjà utilisé.',
  EMAIL_DEJA_UTILISE: 'Une adresse email est déjà utilisée.',
  EMAIL_INVALIDE: "Vérifiez l'adresse email.",
  ETUDIANT_DEJA_INSCRIT: 'Un nom complet ou une adresse email est déjà utilisé.',
  ETUDIANT_INTROUVABLE: "Cet étudiant n'existe plus.",
  GROUPE_CIBLE_INVALIDE: 'Choisissez un autre groupe.',
  GROUPE_COMPLET: 'Ce groupe est complet.',
  GROUPE_INCOMPLET: 'L’inscription doit contenir entre un et trois étudiants pour recevoir un sujet.',
  GROUPE_INTROUVABLE: "Ce groupe n'existe plus.",
  NOMS_IDENTIQUES: 'Les noms complets et les emails doivent être différents.',
  NOMS_INVALIDES: 'Vérifiez les noms complets : ils doivent contenir entre 3 et 100 caractères.',
  SUJET_ATTRIBUE: "Libérez d'abord le sujet.",
  SUJET_INDISPONIBLE: "Ce sujet n'est plus disponible.",
  SUJET_INTROUVABLE: "Ce sujet n'existe plus.",
  TELEPHONE_INVALIDE: 'Le téléphone du chef doit contenir 9 à 15 chiffres.',
};

function showMessage(text, success = false) {
  for (const [box, textElement] of [[messageBox, messageText], [editorFeedback, editorFeedbackText]]) {
    textElement.textContent = text;
    box.hidden = !text;
    box.classList.toggle('success', success);
  }
  if (text && !success && developer) recordDeveloperError(text);
  if (text && !success) messageBox.scrollIntoView({ block: 'nearest' });
}

function recordDeveloperError(message) {
  const list = $('#developer-errors');
  const item = document.createElement('li');
  item.textContent = `${new Date().toLocaleTimeString('fr-FR')} · ${message}`;
  list.prepend(item);
  while (list.children.length > 20) list.lastElementChild.remove();
  $('#developer-errors-empty').hidden = list.children.length > 0;
}

function stopDeveloperView() {
  developer = false;
  for (const channel of presenceChannels) {
    void supabase.removeChannel(channel).then((result) => {
      if (result !== 'ok') console.warn('Fermeture de la présence impossible :', result);
    }).catch((error) => console.warn('Fermeture de la présence impossible :', error));
  }
  presenceChannels = [];
  $('#developer-tab').hidden = true;
  $('#developer-panel').hidden = true;
  $('#developer-errors').replaceChildren();
  $('#developer-errors-empty').hidden = false;
}

function startDeveloperView(generation) {
  developer = true;
  $('#developer-tab').hidden = false;
  $('#developer-database').textContent = 'Vérification…';
  $('#developer-realtime').textContent = 'Connexion…';
  $('#developer-visitors').textContent = 'Indisponible';
  const counts = Array(PRESENCE_SHARDS).fill(null);
  const renderPresence = () => {
    if (!developer || generation !== authGeneration) return;
    const ready = counts.every((count) => count !== null);
    $('#developer-realtime').textContent = ready ? 'Connecté' : 'Connexion ou service indisponible';
    $('#developer-visitors').textContent = ready
      ? String(counts.reduce((sum, count) => sum + count, 0))
      : 'Indisponible';
  };
  for (let shard = 0; shard < counts.length; shard += 1) {
    const channel = supabase.channel(presenceChannelName(shard));
    channel.on('presence', { event: 'sync' }, () => {
      counts[shard] = Object.keys(channel.presenceState()).length;
      renderPresence();
    });
    channel.subscribe((status) => {
      if (!developer || generation !== authGeneration) return;
      if (status === 'SUBSCRIBED') {
        counts[shard] = Object.keys(channel.presenceState()).length;
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        counts[shard] = null;
      }
      renderPresence();
    });
    presenceChannels.push(channel);
  }
}

function describeError(error) {
  const message = error?.message || 'Erreur inconnue.';
  const code = message.match(/(?:^|[\s:])([A-Z][A-Z_]+)(?::|$)/)?.[1];
  return errors[code] || `Opération impossible : ${message}`;
}

function element(tag, text, className) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}

function makeButton(text, className = 'text-button', type = 'button') {
  const result = element('button', text, className);
  result.type = type;
  return result;
}

function addField(form, labelText, name, value, options = {}) {
  const wrapper = element('div', undefined, 'field');
  const label = element('label', labelText);
  const input = document.createElement('input');
  input.name = name;
  input.value = value ?? '';
  input.type = options.type || 'text';
  input.required = Boolean(options.required);
  if (options.minLength) input.minLength = options.minLength;
  if (options.maxLength) input.maxLength = options.maxLength;
  if (options.type === 'tel') input.inputMode = 'tel';
  label.append(input);
  wrapper.append(label);
  form.append(wrapper);
  return input;
}

function addSelect(form, labelText, name, options, placeholder) {
  const wrapper = element('div', undefined, 'field');
  const label = element('label', labelText);
  const select = document.createElement('select');
  select.name = name;
  select.required = true;
  select.add(new Option(placeholder, ''));
  for (const option of options) select.add(new Option(option.label, option.value));
  label.append(select);
  wrapper.append(label);
  form.append(wrapper);
  return select;
}

function confirmButton(label, confirmLabel, operation) {
  const button = makeButton(label, 'text-button danger');
  let timer = null;
  button.addEventListener('click', () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
      button.textContent = label;
      void runOperation(button, operation);
      return;
    }
    button.textContent = confirmLabel;
    timer = setTimeout(() => {
      timer = null;
      button.textContent = label;
    }, 5000);
  });
  return button;
}

function showLogin() {
  stopDeveloperView();
  closeEditor();
  expandedGroupIds.clear();
  authorized = false;
  authGeneration += 1;
  data = { groups: [], subjects: [] };
  groupsList.replaceChildren();
  subjectsList.replaceChildren();
  $('#admin-counts').textContent = '';
  $('#group-search').value = '';
  $('#subject-search').value = '';
  $('#group-status').value = 'all';
  $('#group-sort').value = 'numero';
  $('#create-group-form').reset();
  $('#create-group-form').closest('details').open = false;
  $('#create-subject-form').reset();
  $('#password-form').reset();
  $('#password-details').open = false;
  $('#new-group-subject').replaceChildren();
  $('#groups-tab').setAttribute('aria-pressed', 'true');
  $('#subjects-tab').setAttribute('aria-pressed', 'false');
  $('#developer-tab').setAttribute('aria-pressed', 'false');
  $('#groups-panel').hidden = false;
  $('#subjects-panel').hidden = true;
  dashboard.hidden = true;
  activationScreen.hidden = true;
  initialActivation = false;
  $('#activation-form').reset();
  $('#logout-button').hidden = true;
  loginScreen.hidden = false;
}

async function fetchAll(table, columns, configure = (query) => query) {
  const results = [];
  const pageSize = 500;
  for (let start = 0; ;) {
    const query = supabase.from(table).select(columns, { count: 'exact' }).order('id').range(start, start + pageSize - 1);
    const { data: page, error, count } = await configure(query);
    if (error) throw error;
    if (!Array.isArray(page) || typeof count !== 'number') throw new Error(`Réponse invalide pour ${table}.`);
    results.push(...page);
    if (results.length >= count) return results;
    if (page.length === 0) throw new Error(`Chargement incomplet de ${table}. Actualisez les données.`);
    start += page.length;
  }
}

function groupStatus(group) {
  if (group.membres.length === 0) return ['incomplet', 'Incomplet'];
  if (group.reservation?.statut === 'confirme') return ['confirme', 'Confirmé'];
  if (group.reservation?.statut === 'temporaire') return ['temporaire', 'Temporaire'];
  return ['sans_sujet', 'Sans sujet'];
}

async function loadData() {
  const generation = authGeneration;
  let groups, members, reservations, subjects;
  try {
    [groups, members, reservations, subjects] = await Promise.all([
      fetchAll('groupes', 'id,numero,created_at'),
      fetchAll('etudiants', 'id,groupe_id,nom_complet,email,telephone,role,rang'),
      fetchAll('reservations', 'id,groupe_id,sujet_id,statut,confirmed_at', (query) => query.in('statut', ['temporaire', 'confirme'])),
      fetchAll('sujets', 'id,titre,description,etat'),
    ]);
  } catch (error) {
    if (developer && generation === authGeneration) $('#developer-database').textContent = 'Échec de lecture';
    throw error;
  }
  if (!authorized || generation !== authGeneration) return false;
  const subjectsById = new Map(subjects.map((subject) => [subject.id, subject]));
  const groupsById = new Map(groups.map((group) => [group.id, { ...group, membres: [], reservation: null }]));
  for (const member of members) {
    const group = groupsById.get(member.groupe_id);
    if (!group) throw new Error("Un étudiant appartient à un groupe introuvable. Actualisez les données.");
    group.membres.push(member);
  }
  for (const reservation of reservations) {
    const group = groupsById.get(reservation.groupe_id);
    const subject = subjectsById.get(reservation.sujet_id);
    if (!group || !subject || group.reservation) throw new Error("Les attributions ont changé pendant le chargement. Actualisez les données.");
    group.reservation = { ...reservation, sujet_titre: subject.titre };
  }
  for (const group of groupsById.values()) {
    group.membres.sort((a, b) => a.rang - b.rang);
    [group.statut, group.statut_label] = groupStatus(group);
  }
  data = { groups: [...groupsById.values()], subjects };
  if (developer) $('#developer-database').textContent = 'Réussie';
  renderDashboard();
  return true;
}

async function callRpc(name, args) {
  const { data: result, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return result;
}

async function runOperation(button, operation, { refresh = true, success = 'Modification enregistrée.' } = {}) {
  if (busy || !authorized) return;
  busy = true;
  button.disabled = true;
  const previous = button.textContent;
  button.textContent = 'Patientez…';
  showMessage('');
  let completed = false;
  try {
    await operation();
    completed = true;
    if (refresh && !(await loadData())) return;
    if (authorized) showMessage(success, true);
  } catch (error) {
    if (authorized) {
      const prefix = completed ? 'Modification enregistrée, mais actualisation impossible. ' : '';
      showMessage(prefix + describeError(error));
    }
  } finally {
    button.textContent = previous;
    button.disabled = false;
    busy = false;
  }
}

async function enterDashboard() {
  const { data: role, error } = await supabase.rpc('mon_role_admin');
  if (error) throw error;
  if (role === 'activation' || role === 'activation_initiale') {
    initialActivation = role === 'activation_initiale';
    $('#activation-current-field').hidden = initialActivation;
    $('#activation-current').required = !initialActivation;
    loginScreen.hidden = true;
    dashboard.hidden = true;
    activationScreen.hidden = false;
    $('#logout-button').hidden = false;
    return;
  }
  if (role !== 'professeur' && role !== 'developpeur') {
    const { error: signOutError } = await supabase.auth.signOut();
    showLogin();
    if (signOutError) throw signOutError;
    showMessage(errors.ACCES_REFUSE);
    return;
  }
  authorized = true;
  authGeneration += 1;
  if (role === 'developpeur') startDeveloperView(authGeneration);
  loginScreen.hidden = true;
  activationScreen.hidden = true;
  dashboard.hidden = false;
  $('#logout-button').hidden = false;
  await loadData();
}

function searchKey(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr');
}

function availableSubjects() {
  return data.subjects.filter((subject) => subject.etat === 'disponible')
    .sort((a, b) => a.titre.localeCompare(b.titre, 'fr'));
}

function subjectOptions() {
  return availableSubjects().map((subject) => ({ value: subject.id, label: subject.titre }));
}

function groupName(group) {
  return `${group.membres.length === 1 ? 'Étudiant' : 'Groupe'} ${formatGroupNumber(group.numero)}`;
}

function makeDetails(title) {
  const details = element('details', undefined, 'admin-item');
  details.append(element('summary', title));
  const body = element('div', undefined, 'admin-item-body');
  details.append(body);
  return { details, body };
}

function subform(title) {
  const details = element('details', undefined, 'admin-create');
  details.append(element('summary', title));
  const form = element('form', undefined, 'admin-form');
  details.append(form);
  return { details, form };
}

function renderMember(group, member) {
  const section = element('section', undefined, 'member-edit');
  const role = group.membres.length === 1 ? 'Étudiant' : member.role === 'chef' ? 'Chef de groupe' : `Membre ${member.rang}`;
  section.append(element('h3', role));
  const form = element('form', undefined, 'admin-form');
  addField(form, 'Nom complet', 'name', member.nom_complet, { required: true, minLength: 3, maxLength: 100 });
  addField(form, 'Adresse email', 'email', member.email, { type: 'email', required: true });
  if (member.role === 'chef') addField(form, 'Téléphone', 'phone', member.telephone, { type: 'tel', required: true });
  const save = makeButton('Enregistrer', 'button button-secondary', 'submit');
  form.append(save);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = new FormData(form);
    void runOperation(save, () => callRpc('admin_modifier_etudiant', {
      p_etudiant_id: member.id, p_nom: values.get('name'), p_email: values.get('email'),
      p_telephone: member.role === 'chef' ? values.get('phone') : null,
    }));
  });
  section.append(form);

  if (member.role !== 'chef') {
    const { details, form: leaderForm } = subform('Désigner comme chef');
    addField(leaderForm, 'Téléphone du nouveau chef', 'phone', '', { type: 'tel', required: true });
    const designate = makeButton('Désigner', 'button button-secondary', 'submit');
    leaderForm.append(designate);
    leaderForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = new FormData(leaderForm);
      void runOperation(designate, () => callRpc('admin_definir_chef', {
        p_etudiant_id: member.id, p_telephone: values.get('phone'),
      }));
    });
    section.append(details);
  }

  const targets = data.groups.filter((target) => target.id !== group.id && target.membres.length < 3)
    .sort((a, b) => a.numero - b.numero);
  if (targets.length && (member.role !== 'chef' || group.membres.length === 1)) {
    const { details, form: moveForm } = subform('Déplacer vers un autre groupe');
    addSelect(moveForm, 'Groupe de destination', 'target',
      targets.map((target) => ({ value: target.id, label: groupName(target) })), 'Choisir un groupe');
    if (group.membres.length === 1) {
      moveForm.append(element('p', 'Déplacer le dernier membre dissout le groupe et libère son sujet.', 'admin-hint'));
    }
    const move = confirmButton('Déplacer', 'Confirmer le déplacement', () => {
      if (!moveForm.reportValidity()) throw new Error('Choisissez un groupe de destination.');
      const values = new FormData(moveForm);
      return callRpc('admin_deplacer_etudiant', {
        p_etudiant_id: member.id, p_groupe_cible_id: values.get('target'),
      });
    });
    moveForm.append(move);
    moveForm.addEventListener('submit', (event) => event.preventDefault());
    section.append(details);
  }

  const actions = element('div', undefined, 'admin-actions');
  const remove = confirmButton('Retirer', 'Confirmer le retrait', () => callRpc('admin_retirer_etudiant', { p_etudiant_id: member.id }));
  if (member.role === 'chef' && group.membres.length > 1) {
    remove.disabled = true;
    remove.title = "Désignez d'abord un autre chef.";
    actions.append(element('span', "Désignez d'abord un autre chef pour le retirer.", 'admin-hint'));
  }
  if (group.membres.length === 1) {
    actions.append(element('span', 'Retirer le dernier membre dissout le groupe et libère son sujet.', 'admin-hint'));
  }
  actions.append(remove);
  section.append(actions);
  return section;
}

function formatDate(value) {
  return new Date(value).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
}

function renderMemberCard(member, group) {
  const item = element('li', undefined, 'member-card');
  const header = element('div', undefined, 'member-card-header');
  const role = group.membres.length === 1 ? 'Étudiant' : member.role === 'chef' ? 'Chef' : `Membre ${member.rang}`;
  header.append(
    element('strong', member.nom_complet),
    element('span', role, member.role === 'chef' && group.membres.length > 1 ? 'role-badge is-leader' : 'role-badge'),
  );
  item.append(header, element('p', member.email, 'member-detail'));
  if (member.role === 'chef' && member.telephone) item.append(element('p', `Tél. ${member.telephone}`, 'member-detail'));
  return item;
}

function renderGroup(group) {
  const details = element('details', undefined, 'group-card');
  details.open = expandedGroupIds.has(group.id);
  details.addEventListener('toggle', () => {
    if (details.open) expandedGroupIds.add(group.id);
    else expandedGroupIds.delete(group.id);
  });

  const summary = element('summary', undefined, 'group-card-summary');
  summary.append(
    element('span', groupName(group), 'group-number'),
    element('span', group.reservation?.sujet_titre || 'Sans sujet', group.reservation ? 'group-topic' : 'group-topic is-empty'),
    element('span', group.statut_label, `status-badge status-${group.statut}`),
  );
  details.append(summary);

  const body = element('div', undefined, 'group-card-body');
  body.append(element('p', `Enregistré le ${formatDate(group.created_at)}`, 'admin-meta'));
  const members = element('ul', undefined, 'member-cards');
  if (group.membres.length) members.append(...group.membres.map((member) => renderMemberCard(member, group)));
  else members.append(element('li', 'Aucun membre', 'admin-hint'));
  body.append(members);

  const footer = element('div', undefined, 'group-card-footer');
  const edit = makeButton('Modifier', 'button button-secondary group-edit-button');
  edit.addEventListener('click', () => openEditor(group.id));
  footer.append(edit);
  body.append(footer);
  details.append(body);
  return details;
}

function openEditor(groupId) {
  editingGroupId = groupId;
  fillEditor();
  if (editingGroupId && !editor.open) editor.showModal();
}

function fillEditor() {
  const group = data.groups.find((item) => item.id === editingGroupId);
  if (!group) {
    closeEditor();
    return;
  }
  editorTitle.textContent = groupName(group);
  editorBody.replaceChildren(...renderEditor(group));
}

function closeEditor() {
  if (editor.open) editor.close();
}

editor.addEventListener('close', () => {
  editingGroupId = null;
  editorBody.replaceChildren();
});
$('#group-editor-close').addEventListener('click', closeEditor);

function renderEditor(group) {
  const subjectSection = element('section', undefined, 'editor-section');
  subjectSection.append(element('h3', 'Sujet'));
  subjectSection.append(element('p', group.reservation?.sujet_titre || 'Aucun sujet attribué.', group.reservation ? 'editor-current' : 'admin-hint'));
  if (group.membres.length === 0) {
    subjectSection.append(element('p', 'Ajoutez au moins un étudiant pour attribuer un sujet.', 'admin-hint'));
  } else if (availableSubjects().length) {
    const { details, form } = subform(group.reservation ? 'Changer le sujet' : 'Attribuer un sujet');
    addSelect(form, 'Sujet disponible', 'subject', subjectOptions(), 'Choisir un sujet');
    const assign = makeButton('Attribuer', 'button button-secondary', 'submit');
    form.append(assign);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = new FormData(form);
      void runOperation(assign, () => callRpc('admin_attribuer', {
        p_groupe_id: group.id, p_sujet_id: values.get('subject'),
      }));
    });
    subjectSection.append(details);
  } else if (!group.reservation) {
    subjectSection.append(element('p', 'Aucun sujet disponible.', 'admin-hint'));
  }
  if (group.reservation) {
    const actions = element('div', undefined, 'admin-actions');
    actions.append(confirmButton('Libérer le sujet', 'Confirmer la libération', () => callRpc('admin_liberer', { p_groupe_id: group.id })));
    subjectSection.append(actions);
  }

  const membersSection = element('section', undefined, 'editor-section');
  membersSection.append(element('h3', group.membres.length === 1 ? 'Étudiant' : 'Membres'));
  for (const member of group.membres) {
    const role = group.membres.length === 1 ? 'Étudiant' : member.role === 'chef' ? 'Chef' : `Membre ${member.rang}`;
    const { details, body } = makeDetails(`${member.nom_complet} · ${role}`);
    body.append(renderMember(group, member));
    membersSection.append(details);
  }
  if (group.membres.length < 3) {
    const { details: addDetails, form } = subform('Ajouter un membre');
    addField(form, 'Nom complet', 'name', '', { required: true, minLength: 3, maxLength: 100 });
    addField(form, 'Adresse email', 'email', '', { type: 'email', required: true });
    const add = makeButton('Ajouter', 'button button-secondary', 'submit');
    form.append(add);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = new FormData(form);
      void runOperation(add, () => callRpc('admin_ajouter_etudiant', {
        p_groupe_id: group.id, p_nom: values.get('name'), p_email: values.get('email'),
      }));
    });
    membersSection.append(addDetails);
  }

  const dangerSection = element('section', undefined, 'editor-section');
  dangerSection.append(element('h3', 'Dissolution'));
  dangerSection.append(element('p', 'Le groupe et ses membres sont supprimés, et le sujet est libéré.', 'admin-hint'));
  const dissolve = element('div', undefined, 'admin-actions');
  dissolve.append(confirmButton('Dissoudre le groupe', 'Confirmer la dissolution', () => callRpc('admin_dissoudre_groupe', { p_groupe_id: group.id })));
  dangerSection.append(dissolve);

  return [subjectSection, membersSection, dangerSection];
}

function renderGroups() {
  const term = searchKey($('#group-search').value.trim());
  const status = $('#group-status').value;
  const sort = $('#group-sort').value;
  const groups = data.groups.filter((group) => {
    const text = [groupName(group), group.reservation?.sujet_titre, ...group.membres.flatMap((member) => [member.nom_complet, member.email])];
    return (status === 'all' || group.statut === status) && text.some((value) => searchKey(value).includes(term));
  });
  groups.sort((a, b) => {
    if (sort === 'numero-desc') return b.numero - a.numero;
    if (sort === 'nom') return (a.membres[0]?.nom_complet || '').localeCompare(b.membres[0]?.nom_complet || '', 'fr') || a.numero - b.numero;
    if (sort === 'sujet') return (a.reservation?.sujet_titre || '').localeCompare(b.reservation?.sujet_titre || '', 'fr') || a.numero - b.numero;
    return a.numero - b.numero;
  });
  groupsList.replaceChildren(...groups.map(renderGroup));
  $('#groups-empty').hidden = groups.length !== 0;
}

function renderSubject(subject) {
  const owner = data.groups.find((group) => group.reservation?.sujet_id === subject.id);
  const status = subject.etat === 'disponible' ? 'Disponible' : subject.etat === 'attribue' ? 'Attribué' : 'Réservé';
  const { details, body } = makeDetails(`${subject.titre} · ${status}${owner ? ` · ${groupName(owner)}` : ''}`);
  const form = element('form', undefined, 'admin-form');
  addField(form, 'Titre', 'title', subject.titre, { required: true, minLength: 3, maxLength: 200 });
  const save = makeButton('Enregistrer', 'button button-secondary', 'submit');
  form.append(save);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = new FormData(form);
    void runOperation(save, () => callRpc('admin_modifier_sujet', {
      p_id: subject.id, p_titre: values.get('title'), p_description: subject.description,
    }));
  });
  body.append(form);
  const actions = element('div', undefined, 'admin-actions');
  const remove = confirmButton('Supprimer', 'Confirmer la suppression', () => callRpc('admin_supprimer_sujet', { p_id: subject.id }));
  if (subject.etat !== 'disponible') {
    remove.disabled = true;
    actions.append(element('span', "Libérez d'abord le sujet.", 'admin-hint'));
  }
  actions.append(remove);
  body.append(actions);
  return details;
}

function renderSubjects() {
  const term = searchKey($('#subject-search').value.trim());
  const subjects = data.subjects.filter((subject) => searchKey(subject.titre).includes(term))
    .sort((a, b) => a.titre.localeCompare(b.titre, 'fr'));
  subjectsList.replaceChildren(...subjects.map(renderSubject));
  $('#subjects-admin-empty').hidden = subjects.length !== 0;
}

function renderDashboard() {
  const memberCount = data.groups.reduce((total, group) => total + group.membres.length, 0);
  const subjectCount = availableSubjects().length;
  const plural = (number) => number > 1 ? 's' : '';
  $('#admin-counts').textContent = `${data.groups.length} inscription${plural(data.groups.length)} · ${memberCount} étudiant${plural(memberCount)} · ${subjectCount} sujet${plural(subjectCount)} disponible${plural(subjectCount)}`;
  const select = $('#new-group-subject');
  const selected = select.value;
  select.replaceChildren(new Option('Aucun sujet', ''));
  for (const option of subjectOptions()) select.add(new Option(option.label, option.value));
  if (subjectOptions().some((option) => option.value === selected)) select.value = selected;
  renderGroups();
  renderSubjects();
  if (editingGroupId) fillEditor();
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  button.disabled = true;
  button.textContent = 'Connexion…';
  showMessage('');
  try {
    const username = String(values.get('username')).trim().toLowerCase().replace(/ +/g, ' ');
    if (username.length < 3 || username.length > 40 || !/^[a-z0-9_-]+(?: [a-z0-9_-]+)*$/.test(username)) {
      throw new Error("Nom d'utilisateur invalide.");
    }
    const { error } = await supabase.auth.signInWithPassword({
      email: `${username.replaceAll(' ', '.')}@groupes-ia.invalid`,
      password: values.get('password'),
    });
    if (error) {
      if (error.status === 400) throw new Error("Nom d'utilisateur ou mot de passe incorrect.");
      throw error;
    }
    form.reset();
    await enterDashboard();
  } catch (error) {
    showMessage(describeError(error));
  } finally {
    button.disabled = false;
    button.textContent = 'Se connecter';
    busy = false;
  }
});

$('#activation-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const current = $('#activation-current').value;
  const password = $('#activation-password').value;
  if (password !== $('#activation-confirm').value) {
    showMessage('Les nouveaux mots de passe ne correspondent pas.');
    return;
  }
  if (new TextEncoder().encode(password).length > 72) {
    showMessage('Le nouveau mot de passe ne doit pas dépasser 72 octets.');
    return;
  }
  busy = true;
  button.disabled = true;
  showMessage('');
  try {
    if (await callRpc('activer_admin', { p_mot_de_passe: password })) {
      form.reset();
      await enterDashboard();
      return;
    }
    if (!initialActivation && current === password) throw new Error('Choisissez un mot de passe différent du mot de passe actuel.');
    const attributes = initialActivation ? { password } : { current_password: current, password };
    const { error } = await supabase.auth.updateUser(attributes);
    if (error) throw error;
    if (!(await callRpc('activer_admin', { p_mot_de_passe: password }))) {
      throw new Error("Mot de passe modifié, mais activation impossible. Reconnectez-vous et réessayez.");
    }
    form.reset();
    await enterDashboard();
  } catch (error) {
    showMessage(describeError(error));
  } finally {
    button.disabled = false;
    busy = false;
  }
});

$('#logout-button').addEventListener('click', async () => {
  const { error } = await supabase.auth.signOut();
  if (error) {
    showMessage(describeError(error));
    return;
  }
  showLogin();
  showMessage('');
});

$('#password-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  void runOperation(button, async () => {
    const values = new FormData(form);
    const current = String(values.get('current-password'));
    const password = String(values.get('new-password'));
    if (password !== values.get('confirm-password')) {
      throw new Error('Les nouveaux mots de passe ne correspondent pas.');
    }
    await changePassword(supabase, current, password);
    form.reset();
    $('#password-details').open = false;
  }, { refresh: false, success: 'Mot de passe modifié.' });
});

$('#refresh-button').addEventListener('click', (event) => {
  void runOperation(event.currentTarget, async () => {}, { success: 'Données actualisées.' });
});

for (const [selector, build, filename] of [
  ['#export-groups-button', groupsXlsx, 'groupes_ia'],
  ['#export-students-button', studentsXlsx, 'etudiants_ia'],
]) {
  $(selector).addEventListener('click', (event) => {
    void runOperation(event.currentTarget, async () => {
      if (await loadData()) downloadXlsx(build(data.groups), filename);
    }, { refresh: false, success: 'Export Excel téléchargé.' });
  });
}

const tabs = [
  ['#groups-tab', '#groups-panel'],
  ['#subjects-tab', '#subjects-panel'],
  ['#developer-tab', '#developer-panel'],
];
for (const [button, panel] of tabs) {
  $(button).addEventListener('click', () => {
    for (const [tabButton, tabPanel] of tabs) {
      $(tabButton).setAttribute('aria-pressed', String(tabButton === button));
      $(tabPanel).hidden = tabPanel !== panel;
    }
  });
}

$('#group-search').addEventListener('input', renderGroups);
$('#group-status').addEventListener('change', renderGroups);
$('#group-sort').addEventListener('change', renderGroups);
$('#subject-search').addEventListener('input', renderSubjects);

$('#create-subject-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  void runOperation(button, async () => {
    await callRpc('admin_creer_sujet', { p_titre: values.get('title'), p_description: null });
    form.reset();
  });
});

$('#create-group-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  const members = [{ nom: String(values.get('leader-name')).trim(), email: String(values.get('leader-email')).trim() }];
  for (const prefix of ['member-two', 'member-three']) {
    const name = String(values.get(`${prefix}-name`)).trim();
    const email = String(values.get(`${prefix}-email`)).trim();
    if (Boolean(name) !== Boolean(email)) {
      showMessage("Renseignez le nom et l'email de chaque membre ajouté.");
      return;
    }
    if (name) members.push({ nom: name, email });
  }
  if (!String(values.get('member-two-name')).trim() && String(values.get('member-three-name')).trim()) {
    showMessage("Renseignez le deuxième membre avant le troisième.");
    return;
  }
  const subject = values.get('subject') || null;
  if (subject && members.length === 0) {
    showMessage(errors.GROUPE_INCOMPLET);
    return;
  }
  void runOperation(button, async () => {
    await callRpc('admin_creer_groupe', {
      p_membres: members, p_telephone_chef: values.get('leader-phone'), p_sujet_id: subject,
    });
    form.reset();
    form.closest('details').open = false;
  });
});

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') setTimeout(() => showLogin(), 0);
});

window.addEventListener('error', (event) => {
  if (developer) recordDeveloperError(event.message || 'Erreur JavaScript.');
});
window.addEventListener('unhandledrejection', (event) => {
  if (developer) recordDeveloperError(describeError(event.reason));
});

async function initialize() {
  busy = true;
  try {
    const fragment = new URLSearchParams(location.hash.slice(1));
    const token = fragment.get('activation');
    if (token) {
      history.replaceState(history.state, '', location.pathname + location.search);
      const { error: verifyError } = await supabase.auth.verifyOtp({ token_hash: token, type: 'magiclink' });
      if (verifyError) throw verifyError;
      await enterDashboard();
      return;
    }
    const { data: result, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (result.session) {
      await enterDashboard();
    } else {
      showLogin();
    }
  } catch (error) {
    if (developer) $('#developer-database').textContent = 'Erreur ou service indisponible';
    if (!authorized) showLogin();
    showMessage(describeError(error));
  } finally {
    busy = false;
  }
}

void initialize();
