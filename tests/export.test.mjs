import test from 'node:test';
import assert from 'node:assert/strict';
import { groupsCsv, groupsXlsx, makeCsv, studentsCsv, studentsXlsx } from '../js/export.js';

function readStoredZip(bytes) {
  const entries = new Map();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const size = view.getUint32(offset + 18, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
    entries.set(name, decoder.decode(bytes.subarray(dataStart, dataStart + size)));
    offset = dataStart + size;
  }
  return entries;
}

test('CSV escapes special characters and protects spreadsheet formulas', () => {
  const csv = makeCsv([['=SUM(A1)', ' +cmd', '\t@cmd', '+243123456789', 'nom "complet"', 'ligne\nsuivante']]);
  assert.equal(csv, '\uFEFF"\'=SUM(A1)";"\' +cmd";"\'\t@cmd";"\'+243123456789";"nom ""complet""";"ligne\nsuivante"\r\n');
});

test('exports all members in group and rank order, labeling solo registrations as students', () => {
  const groups = [
    { numero: 12, membres: [{ rang: 1, nom_complet: 'Étudiant Douze', email: 'douze@example.invalid', telephone: '+243123456789', role: 'chef' }], reservation: null, statut_label: 'Sans sujet' },
    { numero: 2, membres: [{ rang: 2, nom_complet: 'Membre Deux', email: 'membre@example.invalid', telephone: null, role: 'membre' }, { rang: 1, nom_complet: 'Chef Deux', email: 'chef@example.invalid', telephone: '123456789', role: 'chef' }], reservation: { sujet_titre: 'Sujet', confirmed_at: null }, statut_label: 'Incomplet' },
  ];
  const groupLines = groupsCsv(groups).trimEnd().split('\r\n');
  const studentLines = studentsCsv(groups).trimEnd().split('\r\n');
  assert.equal(groupLines.length, 3);
  assert.equal(studentLines.length, 4);
  assert.match(groupLines[1], /^"Groupe 002";"Chef Deux"/);
  assert.match(groupLines[2], /^"Étudiant 012";"Étudiant Douze"/);
  assert.match(studentLines[1], /^"Groupe 002";"1";"Chef Deux"/);
  assert.match(studentLines[2], /^"Groupe 002";"2";"Membre Deux"/);
  assert.match(studentLines[3], /^"Étudiant 012";"1";"Étudiant Douze"/);
});

test('creates an Excel workbook with normalized names and preserved accents', () => {
  const groups = [{
    numero: 4,
    membres: [
      { rang: 1, nom_complet: '  Déborah   Ngonde ', email: 'deb@example.invalid', telephone: '+243123456789', role: 'chef' },
      { rang: 2, nom_complet: 'Élodie Test', email: 'elo@example.invalid', telephone: null, role: 'membre' },
    ],
    reservation: { sujet_titre: 'Intelligence artificielle', confirmed_at: null },
    statut_label: 'Confirmé',
  }];
  const groupsEntries = readStoredZip(groupsXlsx(groups));
  const studentsEntries = readStoredZip(studentsXlsx(groups));

  assert.ok(groupsEntries.has('[Content_Types].xml'));
  assert.match(groupsEntries.get('xl/workbook.xml'), /name="Groupes"/);
  assert.match(groupsEntries.get('xl/worksheets/sheet1.xml'), /DÉBORAH NGONDE/);
  assert.match(groupsEntries.get('xl/worksheets/sheet1.xml'), /\+243123456789/);
  assert.match(groupsEntries.get('xl/worksheets/sheet1.xml'), /autoFilter/);
  assert.match(studentsEntries.get('xl/workbook.xml'), /name="Etudiants"/);
  assert.match(studentsEntries.get('xl/worksheets/sheet1.xml'), /ÉLODIE TEST/);
});
