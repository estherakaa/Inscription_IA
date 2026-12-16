function csvCell(value) {
  let text = String(value ?? '');
  if (/^[\t\r\n]|^\s*[=+\-@]/u.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function makeCsv(rows) {
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/gu, (character) => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    "'": '&apos;',
    '"': '&quot;',
  })[character]);
}

function columnName(index) {
  let name = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  }
  return name;
}

function spreadsheetXml(rows) {
  const columnCount = rows.reduce((count, row) => Math.max(count, row.length), 0);
  const rowXml = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      const address = `${columnName(columnIndex)}${rowIndex + 1}`;
      if (typeof value === 'number' && Number.isFinite(value)) {
        return `<c r="${address}"><v>${value}</v></c>`;
      }
      const text = escapeXml(String(value ?? ''));
      return `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
    }).join('');
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join('');
  const columns = Array.from({ length: columnCount }, (_, index) => {
    const contentWidth = rows.reduce((width, row) => Math.max(width, String(row[index] ?? '').length + 2), 0);
    const width = Math.min(60, Math.max(12, contentWidth));
    return `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`;
  }).join('');
  const endCell = `${columnName(columnCount - 1)}${rows.length}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns}</cols><sheetData>${rowXml}</sheetData><autoFilter ref="A1:${endCell}"/></worksheet>`;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);
    const checksum = crc32(data);
    const localHeader = new Uint8Array(30);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(10, 0, true);
    localView.setUint16(12, 0x0021, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localParts.push(localHeader, nameBytes, data);

    const centralHeader = new Uint8Array(46);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0x0021, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint32(42, offset, true);
    centralParts.push(centralHeader, nameBytes);
    offset += localHeader.length + nameBytes.length + data.length;
  }

  const centralDirectory = new Uint8Array(centralParts.reduce((size, part) => size + part.length, 0));
  let centralOffset = 0;
  for (const part of centralParts) {
    centralDirectory.set(part, centralOffset);
    centralOffset += part.length;
  }
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralDirectory.length, true);
  endView.setUint32(16, offset, true);

  const result = new Uint8Array(offset + centralDirectory.length + end.length);
  let resultOffset = 0;
  for (const part of [...localParts, centralDirectory, end]) {
    result.set(part, resultOffset);
    resultOffset += part.length;
  }
  return result;
}

export function makeXlsx(rows, sheetName) {
  const worksheet = spreadsheetXml(rows);
  return zipStore([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml', worksheet],
  ]);
}

export function formatGroupNumber(number) {
  return String(number).padStart(3, '0');
}

function normalizeName(value) {
  return String(value ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleUpperCase('fr-FR');
}

function normalizeNameColumns(rows, columns) {
  return [rows[0], ...rows.slice(1).map((row) => row.map((value, index) => (
    columns.includes(index) ? normalizeName(value) : value
  )))];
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

function groupLabel(group) {
  return `${group.membres.length === 1 ? 'Étudiant' : 'Groupe'} ${formatGroupNumber(group.numero)}`;
}

function groupsRows(groups) {
  const rows = [[
    'Groupe / étudiant', 'Chef de groupe', 'Email du chef', 'Téléphone du chef',
    'Deuxième membre', 'Email du deuxième membre', 'Troisième membre',
    'Email du troisième membre', 'Sujet attribué', 'Date de confirmation', 'Statut',
  ]];
  for (const group of sortedGroups(groups)) {
    const [leader, second, third] = [1, 2, 3].map((rank) => group.membres.find((member) => member.rang === rank));
    rows.push([
      groupLabel(group),
      leader?.nom_complet, leader?.email, leader?.telephone,
      second?.nom_complet, second?.email, third?.nom_complet, third?.email,
      group.reservation?.sujet_titre, formatDate(group.reservation?.confirmed_at), group.statut_label,
    ]);
  }
  return rows;
}

export function groupsCsv(groups) {
  return makeCsv(groupsRows(groups));
}

export function groupsXlsx(groups) {
  return makeXlsx(normalizeNameColumns(groupsRows(groups), [1, 4, 6]), 'Groupes');
}

function studentsRows(groups) {
  const rows = [['Groupe / étudiant', 'Rang', 'Nom complet', 'Email', 'Téléphone', 'Rôle', 'Sujet attribué', 'Statut']];
  for (const group of sortedGroups(groups)) {
    for (const member of [...group.membres].sort((a, b) => a.rang - b.rang)) {
      rows.push([
        groupLabel(group), member.rang, member.nom_complet,
        member.email, member.telephone, member.role === 'chef' ? 'Chef' : 'Membre',
        group.reservation?.sujet_titre, group.statut_label,
      ]);
    }
  }
  return rows;
}

export function studentsCsv(groups) {
  return makeCsv(studentsRows(groups));
}

export function studentsXlsx(groups) {
  return makeXlsx(normalizeNameColumns(studentsRows(groups), [2]), 'Etudiants');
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

export function downloadXlsx(contents, prefix) {
  const date = new Date();
  const localDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${prefix}_${localDate}.xlsx`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
