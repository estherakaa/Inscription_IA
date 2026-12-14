function csvCell(value) {
  let text = String(value ?? '');
  if (/^[\t\r\n]|^\s*[=+\-@]/u.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function makeCsv(rows) {
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

export function formatGroupNumber(number) {
  return String(number).padStart(3, '0');
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Date invalide dans les données exportées.');
  const pad = (part) => String(part).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function sortedGroups(groups) {
  return [...groups].sort((a, b) => a.numero - b.numero);
}

export function groupsCsv(groups) {
  const rows = [[
    'Groupe', 'Chef de groupe', 'Email du chef', 'Téléphone du chef',
    'Deuxième membre', 'Email du deuxième membre', 'Troisième membre',
    'Email du troisième membre', 'Sujet attribué', 'Date de confirmation', 'Statut',
  ]];
  for (const group of sortedGroups(groups)) {
    const [leader, second, third] = [1, 2, 3].map((rank) => group.membres.find((member) => member.rang === rank));
    rows.push([
      `Groupe ${formatGroupNumber(group.numero)}`,
      leader?.nom_complet, leader?.email, leader?.telephone,
      second?.nom_complet, second?.email, third?.nom_complet, third?.email,
      group.reservation?.sujet_titre, formatDate(group.reservation?.confirmed_at), group.statut_label,
    ]);
  }
  return makeCsv(rows);
}

export function studentsCsv(groups) {
  const rows = [['Groupe', 'Rang', 'Nom complet', 'Email', 'Téléphone', 'Rôle', 'Sujet attribué', 'Statut']];
  for (const group of sortedGroups(groups)) {
    for (const member of [...group.membres].sort((a, b) => a.rang - b.rang)) {
      rows.push([
        `Groupe ${formatGroupNumber(group.numero)}`, member.rang, member.nom_complet,
        member.email, member.telephone, member.role === 'chef' ? 'Chef' : 'Membre',
        group.reservation?.sujet_titre, group.statut_label,
      ]);
    }
  }
  return makeCsv(rows);
}

export function downloadCsv(contents, prefix) {
  const date = new Date();
  const localDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const url = URL.createObjectURL(new Blob([contents], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${prefix}_${localDate}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
