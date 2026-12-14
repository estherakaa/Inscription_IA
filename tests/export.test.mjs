import test from 'node:test';
import assert from 'node:assert/strict';
import { groupsCsv, makeCsv, studentsCsv } from '../js/export.js';

test('CSV escapes special characters and protects spreadsheet formulas', () => {
  const csv = makeCsv([['=SUM(A1)', ' +cmd', '\t@cmd', '+243123456789', 'nom "complet"', 'ligne\nsuivante']]);
  assert.equal(csv, '\uFEFF"\'=SUM(A1)";"\' +cmd";"\'\t@cmd";"\'+243123456789";"nom ""complet""";"ligne\nsuivante"\r\n');
});

test('exports all members in group and rank order, including incomplete groups', () => {
  const groups = [
    { numero: 12, membres: [{ rang: 1, nom_complet: 'Chef Douze', email: 'douze@example.invalid', telephone: '+243123456789', role: 'chef' }], reservation: null, statut_label: 'Incomplet' },
    { numero: 2, membres: [{ rang: 2, nom_complet: 'Membre Deux', email: 'membre@example.invalid', telephone: null, role: 'membre' }, { rang: 1, nom_complet: 'Chef Deux', email: 'chef@example.invalid', telephone: '123456789', role: 'chef' }], reservation: { sujet_titre: 'Sujet', confirmed_at: null }, statut_label: 'Incomplet' },
  ];
  const groupLines = groupsCsv(groups).trimEnd().split('\r\n');
  const studentLines = studentsCsv(groups).trimEnd().split('\r\n');
  assert.equal(groupLines.length, 3);
  assert.equal(studentLines.length, 4);
  assert.match(groupLines[1], /^"Groupe 002";"Chef Deux"/);
  assert.match(groupLines[2], /^"Groupe 012";"Chef Douze"/);
  assert.match(studentLines[1], /^"Groupe 002";"1";"Chef Deux"/);
  assert.match(studentLines[2], /^"Groupe 002";"2";"Membre Deux"/);
});
