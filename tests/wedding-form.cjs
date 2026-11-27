// Run with: node --test tests/wedding-form.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createBackend, SHEET_ID } = require('./helpers/fake-sheets.cjs');

// The shortest complete form: every "No" that avoids a follow-up question. Keys are in form order.
const REQUIRED = {
  "Bride's name": 'Ana', "Groom's name": 'Ben', Phone: '937-555-0100', Email: 'ana@example.com',
  'Wedding reception date': '2027-06-12', 'Event start time': '17:00', 'Event end time': '23:00',
  'Will there be a wedding or ring ceremony?': 'No', 'Reception start time': '18:00', 'Location name and address': 'The Barn', 'Contact person': 'Sam',
  'Toast or comments': 'No toast or comments', 'Parents of the bride': 'Mr. and Mrs. Ruiz', 'Parents of the groom': 'Mr. and Mrs. Lee',
  'Bride & groom': 'Mr. and Mrs. Lee', 'Receiving line': 'No', 'Type of meal': 'Dinner', 'Blessing on the food': 'No', 'Dinner music': 'No',
  'Bride and groom first dance': 'No', 'Cutting of the cake': 'No', 'Bouquet toss': 'No', 'Removal and tossing of garter': 'No',
  'Special last song of the event': 'No', 'DJ lights': 'Yes'
};
const FORMAL = 'Formal wedding party introduction';

// Invites columns
const EMAIL = 1, CODE = 2, ID = 3, LINK = 4, OPENED = 5, SAVED = 6, STATUS = 7, MINE = 8;

// A set-up spreadsheet with invites for the given names; returns their codes and IDs.
function ready(...names) {
  const raw = createBackend();
  raw.context.setup();
  const invites = raw.sheet('Invites');
  names.forEach((name, i) => invites.getRange(i + 2, 1).setValue(name));
  if (names.length) raw.context.createInviteCodes();
  const rows = () => invites.table().slice(1);
  const norm = code => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  // The ID of the first person invited to a code. Tests about IDs pass their own.
  const person = code => (rows().find(row => norm(row[CODE]) === norm(code)) || [])[ID] || 'zz00';
  const blank = () => Object.fromEntries(raw.sheet('Questions').table().slice(1).map(row => [row[1], '']).filter(([label]) => label));
  const b = {
    ...raw,
    load: (code, id = person(code)) => raw.load(code, id),
    // Sends the whole form, with every question not given left blank.
    save: (code, answers, extra) => raw.save(code, person(code), typeof answers === 'string' ? answers : { ...blank(), ...answers }, extra),
    // Sends only the answers given, as the page does after an edit.
    patch: (code, id, answers) => raw.save(code, id, answers),
    submit: (code, id = person(code)) => raw.submit(code, id)
  };
  return { b, codes: rows().map(row => row[CODE]), ids: rows().map(row => row[ID]), invites };
}
const column = (sheet, header) => sheet.table()[0].indexOf(header);
// Values made inside the backend's sandbox, as plain data that can be compared.
const plain = value => JSON.parse(JSON.stringify(value));

test('setup creates every tab once and keeps later edits', () => {
  const b = createBackend();
  b.context.setup();
  for (const name of ['Invites', 'Questions', 'Settings', 'Pricing', 'Responses', 'Changed by']) assert.ok(b.sheet(name), name);
  const questions = b.sheet('Questions');
  const count = questions.getLastRow();
  assert.ok(count > 40);
  assert.deepEqual(b.sheet('Responses').table()[0], ['Code', 'Name', 'First saved', 'Last saved', 'Submitted', 'Submitted by']);
  assert.deepEqual(b.sheet('Changed by').table()[0], ['Code', 'Name']);
  assert.deepEqual(b.sheet('Invites').table()[0], ['Name', 'Email', 'Code', 'ID', 'Link', 'Opened', 'Last saved', 'Status', 'My link']);
  assert.deepEqual(questions.table()[0], ['Section', 'Question', 'Type', 'Options', 'Optional', 'Show only if', 'Help text']);

  questions.getRange(2, 2).setValue('Partner one');
  b.sheet('Settings').getRange(3, 2).setValue('Our planner');
  b.sheet('Pricing').getRange(2, 2).setValue('$450');
  b.context.setup();
  assert.equal(b.sheet('Pricing').table()[1][1], '$450');
  assert.equal(b.sheet('Pricing').getLastRow(), 6);
  assert.equal(questions.getLastRow(), count);
  assert.equal(questions.table()[1][1], 'Partner one');
  assert.equal(b.sheet('Settings').table()[2][1], 'Our planner');
  assert.equal(b.sheet('Settings').getLastRow(), 10);
  // No contact details are kept in or sent by the form.
  assert.equal(JSON.stringify(b.sheet('Settings').table()).toLowerCase().includes('contact'), false);
});

test('every invited name gets a distinct code and link, and existing codes are kept', () => {
  const { b, codes, ids, invites } = ready('Ana & Ben', 'Cara & Dev', 'Eli & Fay');
  assert.equal(new Set(codes).size, 3);
  for (const code of codes) assert.match(code, /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
  assert.equal(invites.table()[1][LINK], `https://djdayoh.github.io/wedding/?code=${codes[0]}&id=${ids[0]}`);
  assert.equal(invites.table()[1][MINE], `https://djdayoh.github.io/wedding/?code=${codes[0]}&id=DJAY`);

  invites.getRange(5, 1).setValue('Gus & Hana');
  b.context.createInviteCodes();
  const after = invites.table().slice(1).map(row => row[CODE]);
  assert.deepEqual(after.slice(0, 3), codes);
  assert.equal(new Set(after).size, 4);
  assert.match(b.alerts.at(-1), /Created 1 new code\./);
});

test('creating codes explains what is missing instead of failing', () => {
  const { b } = ready();
  b.context.createInviteCodes();
  assert.match(b.alerts.at(-1), /Type a name/);
});

test('a wrong, short, or missing code reveals nothing', () => {
  const { b } = ready('Ana & Ben');
  for (const code of ['AAAAA-AAAAA', 'abc', '', undefined]) {
    assert.deepEqual(b.load(code), { status: 'invalid' });
    assert.deepEqual(b.save(code, REQUIRED), { status: 'invalid' });
  }
  assert.equal(b.sheet('Responses').getLastRow(), 1);
  assert.equal(b.locked(), false);
});

test('loading returns the form for that invite and records the first open only', () => {
  const { b, codes, invites } = ready('Ana & Ben');
  const form = b.load(codes[0]);
  assert.equal(form.status, 'success');
  assert.equal(form.name, 'Ana & Ben');
  assert.equal(form.settings.title, 'Wedding Reception Form');
  assert.deepEqual(Object.keys(form.settings), ['business', 'title', 'welcome', 'thanks', 'tagline']);
  assert.deepEqual(form.answers, {});
  assert.equal(form.savedAt, '');
  const dinner = form.questions.find(q => q.label === 'Dinner music');
  assert.deepEqual({ ...dinner, options: [...dinner.options], showIf: [...dinner.showIf] },
    { section: 'Reception and dinner', type: 'choice', label: 'Dinner music', options: ['Yes', 'No'], required: true, showIf: [], help: 'Background music during the meal.' });
  assert.equal(form.questions.find(q => q.label === 'Mother / son dance song').section, 'Formal and reception events');
  assert.equal(form.questions.some(q => q.label === 'Bridal party dance'), false);
  assert.equal(form.questions.filter(q => q.type === 'note').length, 1);

  const opened = invites.raw()[1][OPENED];
  assert.ok(opened instanceof Date || Object.prototype.toString.call(opened) === '[object Date]');
  b.load(codes[0]);
  assert.equal(invites.raw()[1][OPENED], opened);
});

test('answers save to one row per code and come back on the next visit', () => {
  const { b, codes, invites } = ready('Ana & Ben', 'Cara & Dev');
  const answers = { ...REQUIRED, 'Event start time': '17:30', 'Event end time': '00:15', 'Dinner music': 'Yes',
    'Location name and address': 'The Barn\n12 Mill Rd', 'Estimated number of guests': '150' };
  const first = b.save(codes[0], answers, { saveId: 'abc12345' });
  assert.equal(first.status, 'success');
  assert.ok(!Number.isNaN(Date.parse(first.savedAt)));

  const responses = b.sheet('Responses');
  assert.equal(responses.getLastRow(), 2);
  const row = responses.table()[1];
  assert.equal(row[0], codes[0]);
  assert.equal(row[1], 'Ana & Ben');
  assert.equal(row[column(responses, 'Wedding reception date')], '2027-06-12');
  assert.equal(row[column(responses, 'Event start time')], '5:30 PM');
  assert.equal(row[column(responses, 'Event end time')], '12:15 AM');
  assert.equal(row[column(responses, 'Estimated number of guests')], '150');

  const form = b.load(codes[0]);
  assert.deepEqual({ ...form.answers }, answers);
  assert.equal(form.savedAt, first.savedAt);
  assert.equal(form.saveId, 'abc12345');
  assert.ok(invites.raw()[1][SAVED]);

  // Saving again updates the same row and keeps the first-saved time.
  const firstSaved = responses.raw()[1][2];
  assert.equal(b.save(codes[0], { ...answers, 'Dinner music': 'No' }).status, 'success');
  assert.equal(responses.getLastRow(), 2);
  assert.equal(responses.raw()[1][2], firstSaved);
  assert.equal(b.load(codes[0]).answers['Dinner music'], 'No');

  // The other invite has its own row and cannot see these answers.
  assert.deepEqual({ ...b.load(codes[1]).answers }, {});
  assert.equal(b.save(codes[1], { ...REQUIRED, "Bride's name": 'Cara' }).status, 'success');
  assert.equal(responses.getLastRow(), 3);
  assert.equal(b.load(codes[0]).answers["Bride's name"], 'Ana');
  assert.equal(b.load(codes[1]).answers["Bride's name"], 'Cara');
  assert.equal(b.locked(), false);
});

test('codes work typed in lower case or without the dash', () => {
  const { b, codes } = ready('Ana & Ben');
  const typed = codes[0].toLowerCase().replace('-', ' ');
  assert.equal(b.save(typed, REQUIRED).status, 'success');
  assert.equal(b.load(typed).answers.Phone, '937-555-0100');
  assert.equal(b.sheet('Responses').getLastRow(), 2);
});

test('an unfinished form is saved as it stands, with what is still needed reported', () => {
  const { b, codes, invites } = ready('Ana & Ben');
  // One section's worth of answers, as the page sends after the first section is saved.
  const first = b.save(codes[0], { "Bride's name": 'Ana', "Groom's name": 'Ben', Phone: '   ' });
  assert.equal(first.status, 'success');
  assert.deepEqual([...first.missing], Object.keys(REQUIRED).slice(2));
  const responses = b.sheet('Responses');
  assert.equal(responses.getLastRow(), 2);
  assert.deepEqual({ ...b.load(codes[0]).answers }, { "Bride's name": 'Ana', "Groom's name": 'Ben' });
  assert.equal(invites.table()[1][STATUS], '23 answers still needed');

  const { Phone, ...rest } = REQUIRED;
  assert.deepEqual([...b.save(codes[0], rest).missing], ['Phone']);
  assert.equal(invites.table()[1][STATUS], '1 answer still needed');
  assert.deepEqual([...b.save(codes[0], REQUIRED).missing], []);
  assert.equal(invites.table()[1][STATUS], 'Complete, not submitted');
  assert.equal(responses.getLastRow(), 2);
  // Removing an answer later makes the form incomplete again.
  assert.deepEqual([...b.save(codes[0], { ...REQUIRED, Email: '' }).missing], ['Email']);
  assert.equal(invites.table()[1][STATUS], '1 answer still needed');
  assert.equal(b.locked(), false);
});

test('answers that are not a set of questions and answers are refused', () => {
  const { b, codes } = ready('Ana & Ben');
  for (const bad of ['not json', '[]', 'null', '"text"']) assert.equal(b.save(codes[0], bad).status, 'error');
  assert.equal(b.sheet('Responses').getLastRow(), 1);
  assert.equal(b.locked(), false);
});

test('typed text never becomes a formula, date, or number in the sheet', () => {
  // The leading apostrophe is how the owner would type a name starting with "=" as text.
  const { b, codes } = ready("'=Ana");
  const tricky = { ...REQUIRED, "Bride's name": '=HYPERLINK("http://x","y")', "Groom's name": "'Til Tuesday", Phone: '+1 937 555 0100',
    'Contact person': '-Sam', 'Blessing on the food': 'Yes', 'Blessing by': '@pastor', 'Estimated number of guests': '007',
    'Bride and groom first dance': 'Yes', 'First dance song': '+1 — Martin Garrix' };
  assert.equal(b.save(codes[0], tricky).status, 'success');
  const responses = b.sheet('Responses');
  for (const [r, row] of responses.raw().entries()) {
    row.forEach((value, c) => {
      assert.ok(!(value instanceof b.Formula), `formula at row ${r + 1}, column ${c + 1}`);
      if (c > 3 && r > 0) assert.equal(typeof value, 'string');
    });
  }
  assert.equal(responses.table()[1][1], '=Ana');
  assert.deepEqual({ ...b.load(codes[0]).answers }, tricky);
  // Re-saving rewrites the whole row; the values must survive that too.
  assert.equal(b.save(codes[0], tricky).status, 'success');
  assert.deepEqual({ ...b.load(codes[0]).answers }, tricky);
});

test('only current questions and their listed options are stored', () => {
  const { b, codes } = ready('Ana & Ben');
  const questions = b.sheet('Questions');
  const next = questions.getLastRow() + 1;
  questions.getRange(next, 1, 1, 4).setValues([['Music', 'Favorite genres', 'Pick many', 'Pop, Country, Rock']]);
  const result = b.save(codes[0], { ...REQUIRED, 'Dollar dance': 'Maybe', 'Type of meal': 'Dinner', 'Favorite genres': 'Rock, Jazz, Pop',
    'Not a question': 'x', __proto__: 'y', 'Estimated number of guests': { nested: true }, 'Contact person': '  Sam \n  Lee  ' });
  assert.equal(result.status, 'success');
  const responses = b.sheet('Responses');
  const saved = b.load(codes[0]).answers;
  assert.equal(saved['Dollar dance'], undefined);
  assert.equal(saved['Type of meal'], 'Dinner');
  assert.equal(saved['Favorite genres'], 'Pop, Rock');
  assert.equal(saved['Estimated number of guests'], undefined);
  assert.equal(saved['Contact person'], 'Sam Lee');
  assert.equal(column(responses, 'Not a question'), -1);
  const longest = b.save(codes[0], { ...REQUIRED, 'Location name and address': 'x'.repeat(9000), 'Contact person': 'y'.repeat(900) });
  assert.equal(longest.status, 'success');
  assert.equal(b.load(codes[0]).answers['Location name and address'].length, 5000);
  assert.equal(b.load(codes[0]).answers['Contact person'].length, 500);
});

test('editing the Questions tab changes the form without losing earlier answers', () => {
  const { b, codes } = ready('Ana & Ben');
  assert.equal(b.save(codes[0], REQUIRED).status, 'success');
  const questions = b.sheet('Questions');
  const responses = b.sheet('Responses');
  const widthBefore = responses.getLastColumn();

  // Rename one question, remove another, add a required one, and repeat an existing one.
  const labels = questions.table().map(row => row[1]);
  questions.getRange(labels.indexOf('Phone') + 1, 2).setValue('Best phone number');
  questions.getRange(labels.indexOf('Contact person') + 1, 1, 1, 6).setValues([['', '', '', '', '', '']]);
  const next = questions.getLastRow() + 1;
  questions.getRange(next, 1, 2, 5).setValues([
    ['Package', 'Wedding package', 'Pick one', 'Silver, Gold', ''],
    ['', 'Email', 'Short answer', '', '']
  ]);

  const form = b.load(codes[0]);
  assert.equal(form.questions.filter(q => q.label === 'Email').length, 1);
  assert.equal(form.questions.find(q => q.label === 'Wedding package').section, 'Package');
  assert.equal(form.answers.Phone, undefined);
  assert.deepEqual([...b.save(codes[0], REQUIRED).missing], ['Best phone number', 'Wedding package']);

  const { Phone, ...rest } = REQUIRED;
  assert.equal(b.save(codes[0], { ...rest, 'Best phone number': '937-555-0199', 'Wedding package': 'Gold' }).status, 'success');
  assert.equal(responses.getLastColumn(), widthBefore + 2);
  const row = responses.table()[1];
  assert.equal(row[column(responses, 'Phone')], '937-555-0100');
  assert.equal(row[column(responses, 'Contact person')], 'Sam');
  assert.equal(row[column(responses, 'Best phone number')], '937-555-0199');
  assert.equal(row[column(responses, 'Wedding package')], 'Gold');
});

test('a form with more questions than the sheet has columns still saves', () => {
  const { b, codes } = ready('Ana & Ben');
  const responses = b.sheet('Responses');
  assert.ok(b.sheet('Questions').getLastRow() > responses.getMaxColumns());
  responses.maxRows = 1;
  assert.equal(b.save(codes[0], { ...REQUIRED, 'Bride & groom': 'Mr. and Mrs. Lee' }).status, 'success');
  assert.equal(b.load(codes[0]).answers['Bride & groom'], 'Mr. and Mrs. Lee');
});

test('unknown actions and backend failures return an error without leaving the lock held', () => {
  const { b, codes } = ready('Ana & Ben');
  assert.equal(b.context.doGet({ parameter: {} }).status, 'error');
  assert.equal(b.context.doPost({ parameter: { code: codes[0] } }).status, 'error');
  assert.equal(b.context.doGet().status, 'error');
  b.sheet('Responses').getRange = () => { throw new Error('Service unavailable'); };
  assert.equal(b.save(codes[0], REQUIRED).status, 'error');
  // The reply says in a word what kind of failure it was; the details stay in the log.
  assert.equal(b.save(codes[0], REQUIRED).reason, 'unexpected');
  b.sheet('Settings').getDataRange = () => { throw new Error('You do not have permission to call SpreadsheetApp.openById'); };
  assert.deepEqual(b.load(codes[0]), { status: 'error', message: 'The form is unavailable right now.', reason: 'not-authorized' });
  assert.equal(b.locked(), false);
});

// ====== Follow-up questions and songs ======

const missing = (b, code, answers) => [...(b.save(code, answers).missing || [])];

test('the form asks for everything except the questions marked optional', () => {
  const { b, codes } = ready('Ana & Ben');
  const questions = b.load(codes[0]).questions.filter(q => q.type !== 'note');
  const optional = questions.filter(q => !q.required).map(q => q.label);
  assert.deepEqual(optional, ['Estimated number of guests', 'Other ceremony notes', 'Entrance of the bride and groom', 'Flower girl & ring bearer',
    'Other introduction and toast notes', 'Father / daughter dance', 'Mother / son dance', 'Dollar dance', 'Additional comments']);
  assert.deepEqual(questions.filter(q => q.type === 'song').map(q => q.label), ['Entrance music for the bride and groom',
    'Exit music from the wedding area for the bride and groom', 'First dance song', 'Father / daughter dance song',
    'Mother / son dance song', 'Cake cutting song', 'Bouquet toss song', 'Garter song', 'Last song']);
  // Every song is a follow-up, so no song picker shows until its event is chosen.
  assert.ok(questions.filter(q => q.type === 'song').every(q => q.showIf.length === 1 && q.required));
  assert.deepEqual([...new Set(questions.map(q => q.section))], ['General information', 'Wedding or ring ceremony',
    'Introductions and toasts', 'Reception and dinner', 'Formal and reception events', 'Additional comments']);
  // The general section opens with the overall event times, ahead of the ceremony and reception ones.
  assert.deepEqual(questions.filter(q => q.section === 'General information' && (q.type === 'time' || q.label.startsWith('Will there'))).map(q => q.label),
    ['Event start time', 'Event end time', 'Will there be a wedding or ring ceremony?', 'Ceremony start time', 'Reception start time']);
  // The dances, cake, tosses, last song, and DJ lights share one section; comments have their own at the end.
  const events = questions.filter(q => q.section === 'Formal and reception events').map(q => q.label);
  assert.deepEqual([events[0], events.at(-1)], ['Bride and groom first dance', 'DJ lights']);
  assert.equal(events.length, 16);
  assert.deepEqual(questions.filter(q => q.section === 'Additional comments').map(q => [q.label, q.type, q.required]), [['Additional comments', 'long', false]]);
  assert.match(questions.find(q => q.label === 'Receiving line').help, /greet each guest/);
  assert.equal(questions.some(q => q.label === 'Reception line'), false);
  assert.equal(questions.filter(q => q.section === 'Introductions and toasts').at(-1).label, 'Other introduction and toast notes');
  // With every follow-up avoided, exactly the always-asked required questions are needed.
  assert.deepEqual(missing(b, codes[0], {}), Object.keys(REQUIRED));
  assert.deepEqual(missing(b, codes[0], REQUIRED), []);
  // A question added to the sheet is required unless its Optional column says so.
  const sheet = b.sheet('Questions');
  const next = sheet.getLastRow() + 1;
  sheet.getRange(next, 1, 3, 5).setValues([['Extras', 'Photo booth', 'Yes / No', '', ''], ['', 'Uplighting color', 'Short answer', '', 'Yes'], ['', 'Karaoke', 'Yes / No', '', 'yes']]);
  assert.deepEqual(b.load(codes[0]).questions.slice(-3).map(q => q.required), [true, false, false]);
  assert.deepEqual(missing(b, codes[0], REQUIRED), ['Photo booth']);
});

test('a song is required only when its event is happening, and "No preference" counts', () => {
  const { b, codes } = ready('Ana & Ben');
  const events = { 'Cutting of the cake': 'Yes', 'Bouquet toss': 'Yes', 'Removal and tossing of garter': 'Yes', 'Special last song of the event': 'Yes' };
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, ...events }), ['Cake cutting song', 'Bouquet toss song', 'Garter song', 'Last song']);
  const songs = { 'Cake cutting song': 'Sugar — Maroon 5', 'Bouquet toss song': 'No preference', 'Garter song': 'No preference', 'Last song': 'Closing Time — Semisonic' };
  assert.equal(b.save(codes[0], { ...REQUIRED, ...events, ...songs }).status, 'success');
  assert.deepEqual({ ...b.load(codes[0]).answers }, { ...REQUIRED, ...events, ...songs });

  // Changing an event to "No" drops its song, even if the page still sends one.
  assert.equal(b.save(codes[0], { ...REQUIRED, ...events, ...songs, 'Cutting of the cake': 'No' }).status, 'success');
  const saved = b.load(codes[0]).answers;
  assert.equal(saved['Cake cutting song'], undefined);
  assert.equal(saved['Last song'], 'Closing Time — Semisonic');
  const responses = b.sheet('Responses');
  assert.equal(responses.table()[1][column(responses, 'Cake cutting song')], '');
  // The first dance needs a yes or no; the parent dances can be left unanswered. A yes asks for the song.
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Bride and groom first dance': '' }), ['Bride and groom first dance']);
  const dances = { 'Bride and groom first dance': 'Yes', 'Father / daughter dance': 'Yes', 'Mother / son dance': 'Yes' };
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, ...dances }), ['First dance song', 'Father / daughter dance song', 'Mother / son dance song']);
  // These three dances need an actual song: "No preference" is not offered and is not accepted.
  const chosen = { ...REQUIRED, ...dances, 'Mother / son dance': 'No', 'First dance song': 'At Last — Etta James' };
  assert.deepEqual(missing(b, codes[0], { ...chosen, 'Father / daughter dance song': 'No preference' }), ['Father / daughter dance song']);
  assert.deepEqual(missing(b, codes[0], { ...chosen, 'First dance song': 'no preference', 'Father / daughter dance song': 'My Girl — The Temptations' }), ['First dance song']);
  assert.deepEqual(missing(b, codes[0], { ...chosen, 'Father / daughter dance song': 'My Girl — The Temptations' }), []);
  const offers = Object.fromEntries(b.load(codes[0]).questions.filter(q => q.type === 'song').map(q => [q.label, q.noPreference]));
  assert.deepEqual(offers, { 'Entrance music for the bride and groom': true, 'Exit music from the wedding area for the bride and groom': true,
    'First dance song': false, 'Father / daughter dance song': false, 'Mother / son dance song': false,
    'Cake cutting song': true, 'Bouquet toss song': true, 'Garter song': true, 'Last song': true });
  // The Options cell of a Song question is what turns the button on.
  const sheet = b.sheet('Questions');
  sheet.getRange(sheet.table().findIndex(row => row[1] === 'First dance song') + 1, 4).setValue('no preference');
  assert.equal(b.load(codes[0]).questions.find(q => q.label === 'First dance song').noPreference, true);
  assert.deepEqual(missing(b, codes[0], { ...chosen, 'First dance song': 'No preference', 'Father / daughter dance song': 'My Girl — The Temptations' }), []);
});

test('the ceremony is asked about up front and brings its own section', () => {
  const { b, codes } = ready('Ana & Ben');
  const questions = b.load(codes[0]).questions;
  const sectionOf = label => questions.find(q => q.label === label).section;
  assert.equal(sectionOf('Will there be a wedding or ring ceremony?'), 'General information');
  assert.equal(sectionOf('Ceremony start time'), 'General information');
  // Every question in the ceremony section is a follow-up, so the section shows only after a yes.
  const section = questions.filter(q => q.section === 'Wedding or ring ceremony');
  assert.deepEqual(section.map(q => q.label), ['Entrance music for the bride and groom',
    'Exit music from the wedding area for the bride and groom', 'Prelude wedding music', 'Other ceremony notes']);
  assert.ok(section.every(q => q.showIf.length === 1 && q.showIf[0].question === 'Will there be a wedding or ring ceremony?'));

  const ceremony = { ...REQUIRED, 'Will there be a wedding or ring ceremony?': 'Yes' };
  assert.deepEqual(missing(b, codes[0], ceremony), ['Ceremony start time', 'Entrance music for the bride and groom',
    'Exit music from the wedding area for the bride and groom', 'Prelude wedding music']);
  const details = { 'Ceremony start time': '16:00', 'Entrance music for the bride and groom': 'Canon in D — Pachelbel',
    'Exit music from the wedding area for the bride and groom': 'No preference', 'Prelude wedding music': 'Yes' };
  assert.deepEqual(missing(b, codes[0], { ...ceremony, ...details }), []);
  assert.deepEqual(missing(b, codes[0], { ...ceremony, ...details, 'Other ceremony notes': 'Outdoors,\nweather permitting' }), []);
  assert.equal(b.load(codes[0]).answers['Other ceremony notes'], 'Outdoors,\nweather permitting');
  // Answering "No" afterwards drops the ceremony details, notes included.
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, ...details, 'Other ceremony notes': 'x' }), []);
  const saved = b.load(codes[0]).answers;
  for (const label of [...Object.keys(details), 'Other ceremony notes']) assert.equal(saved[label], undefined);
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Blessing on the food': 'Yes' }), ['Blessing by']);
});

test('the meal question covers dinner, a cocktail hour, or both, and a cocktail hour brings its follow-ups', () => {
  const { b, codes } = ready('Ana & Ben');
  const section = b.load(codes[0]).questions.filter(q => q.section === 'Reception and dinner');
  assert.deepEqual(section.map(q => q.label), ['Receiving line', 'Type of meal', 'Cocktail hour start time', 'Music during cocktail hour',
    'Blessing on the food', 'Blessing by', 'Dinner music']);
  const meal = section.find(q => q.label === 'Type of meal');
  assert.deepEqual([[...meal.options], meal.required], [['Dinner', 'Cocktail hour', 'Both'], true]);
  assert.match(meal.help, /social hour/);

  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Type of meal': '' }), ['Type of meal']);
  // Dinner alone asks nothing more; a cocktail hour, alone or with dinner, asks when it starts and about music.
  assert.deepEqual(missing(b, codes[0], REQUIRED), []);
  for (const choice of ['Cocktail hour', 'Both']) {
    assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Type of meal': choice }), ['Cocktail hour start time', 'Music during cocktail hour']);
  }
  const details = { 'Type of meal': 'Both', 'Cocktail hour start time': '16:30', 'Music during cocktail hour': 'Yes' };
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, ...details }), []);
  const responses = b.sheet('Responses');
  const row = responses.table()[1];
  assert.deepEqual(['Type of meal', 'Cocktail hour start time', 'Music during cocktail hour'].map(h => row[column(responses, h)]), ['Both', '4:30 PM', 'Yes']);
  // Going back to dinner only drops the cocktail hour details, and the old choices are no longer accepted.
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, ...details, 'Type of meal': 'Dinner' }), []);
  const saved = b.load(codes[0]).answers;
  for (const label of ['Cocktail hour start time', 'Music during cocktail hour']) assert.equal(saved[label], undefined);
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Type of meal': "Hors d'oeuvres" }), ['Type of meal']);
});

test('bridal party names are required only for the introductions or toasts that need them', () => {
  const { b, codes } = ready('Ana & Ben');
  const entrance = 'Entrance of the bride and groom';
  const party = { 'Bridesmaids & groomsmen': [['Cara', 'Dev']], 'Maid/Matron of honor': 'Eve', 'Best man': 'Finn' };
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, [entrance]: FORMAL }), Object.keys(party));
  assert.equal(b.save(codes[0], { ...REQUIRED, [entrance]: FORMAL, ...party, 'Flower girl & ring bearer': 'Gia & Hal' }).status, 'success');

  // Toasts or comments need the maid of honor and best man, but not the bridesmaids.
  for (const toast of ['Toast', 'Comments']) {
    assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Toast or comments': toast }), ['Maid/Matron of honor', 'Best man']);
  }
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, [entrance]: 'Only introductions of the bride and groom' }), []);

  // With neither, the names are not asked for and anything sent for them is not kept.
  assert.equal(b.save(codes[0], { ...REQUIRED, ...party }).status, 'success');
  const saved = b.load(codes[0]).answers;
  for (const label of Object.keys(party)) assert.equal(saved[label], undefined);
  // Parents are always required.
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Parents of the bride': '', 'Parents of the groom': ' ' }), ['Parents of the bride', 'Parents of the groom']);
});

test('bridesmaids and groomsmen are numbered pairs kept in one cell', () => {
  const { b, codes } = ready('Ana & Ben');
  const LABEL = 'Bridesmaids & groomsmen';
  const question = b.load(codes[0]).questions.find(q => q.label === LABEL);
  assert.deepEqual(plain(question), { section: 'Introductions and toasts', type: 'pairs', label: LABEL, options: ['Bridesmaid', 'Groomsman'],
    required: true, showIf: [{ question: 'Entrance of the bride and groom', values: ['formal wedding party introduction'] }],
    help: 'In the order they will be announced. Leave a box empty if someone walks in alone.', start: 3, max: 7 });

  const formal = { ...REQUIRED, 'Entrance of the bride and groom': FORMAL, 'Maid/Matron of honor': 'Eve', 'Best man': 'Finn' };
  const responses = b.sheet('Responses');
  const cell = () => responses.table()[1][column(responses, LABEL)];
  const saved = () => plain(b.load(codes[0]).answers[LABEL]);

  // Either name can be left out, a blank pair in the middle keeps its number, and blank pairs at the end are dropped.
  const pairs = [['Cara Diaz', 'Dev Shah'], ['  Eve   Park ', ''], ['', ''], ['', 'Finn: the "Fox" Cole'], ['', ''], [' ', '']];
  assert.deepEqual(missing(b, codes[0], { ...formal, [LABEL]: pairs }), []);
  assert.equal(cell(), 'Bridesmaid #1: Cara Diaz | Groomsman #1: Dev Shah\nBridesmaid #2: Eve Park | Groomsman #2:\n' +
    'Bridesmaid #3: | Groomsman #3:\nBridesmaid #4: | Groomsman #4: Finn: the "Fox" Cole');
  assert.deepEqual(saved(), [['Cara Diaz', 'Dev Shah'], ['Eve Park', ''], ['', ''], ['', 'Finn: the "Fox" Cole']]);

  // One name anywhere answers the question; none at all leaves it needed for a formal introduction.
  assert.deepEqual(missing(b, codes[0], { ...formal, [LABEL]: [['', ''], ['', 'Dev']] }), []);
  for (const empty of [[], [['', ''], [' ', '']], '', 'Cara & Dev', { 0: ['Cara', 'Dev'] }, [null, 7, 'x'], undefined]) {
    assert.deepEqual(missing(b, codes[0], { ...formal, [LABEL]: empty }), [LABEL]);
    assert.equal(cell(), '');
    assert.equal(b.load(codes[0]).answers[LABEL], undefined);
  }

  // No more than seven pairs are kept, and a name cannot break the one-pair-per-line layout or become a formula.
  const many = Array.from({ length: 9 }, (_, i) => [`B${i + 1}`, `G${i + 1}`]);
  assert.equal(b.save(codes[0], { ...formal, [LABEL]: many }).status, 'success');
  assert.deepEqual(saved(), many.slice(0, 7));
  const odd = [['=SUM(1)|x\nBridesmaid #9: y', 'z'.repeat(300)], [5, { name: 'x' }]];
  assert.equal(b.save(codes[0], { ...formal, [LABEL]: odd }).status, 'success');
  assert.deepEqual(saved(), [['=SUM(1)/x Bridesmaid #9: y', 'z'.repeat(100)]]);
  assert.ok(responses.raw()[1].every(value => !(value instanceof b.Formula)));

  // A cell the owner retyped by hand still comes back, and without a formal introduction the names are not kept.
  responses.getRange(2, column(responses, LABEL) + 1).setValue('Cara and Dev\nBridesmaid: Eve | Groomsman: Finn');
  assert.deepEqual(saved(), [['Cara and Dev', ''], ['Eve', 'Finn']]);
  assert.equal(b.save(codes[0], { ...REQUIRED, [LABEL]: pairs }).status, 'success');
  assert.equal(cell(), '');

  // The two names in Options label each side; without two of them the usual labels are used.
  const questions = b.sheet('Questions');
  const row = questions.table().findIndex(r => r[1] === LABEL) + 1;
  questions.getRange(row, 4).setValue('Attendant: bride, Attendant | groom, Extra');
  assert.deepEqual(plain(b.load(codes[0]).questions.find(q => q.label === LABEL).options), ['Attendant bride', 'Attendant groom']);
  assert.equal(b.save(codes[0], { ...formal, [LABEL]: [['Cara', 'Dev']] }).status, 'success');
  assert.equal(cell(), 'Attendant bride #1: Cara | Attendant groom #1: Dev');
  assert.deepEqual(saved(), [['Cara', 'Dev']]);
  questions.getRange(row, 4).setValue('Attendant');
  assert.deepEqual(plain(b.load(codes[0]).questions.find(q => q.label === LABEL).options), ['Bridesmaid', 'Groomsman']);
});

test('the page receives each follow-up rule, and mistakes in a rule fail open', () => {
  const { b, codes } = ready('Ana & Ben');
  const questions = b.sheet('Questions');
  const rules = label => b.load(codes[0]).questions.find(q => q.label === label).showIf.map(rule => ({ question: rule.question, values: [...rule.values] }));
  assert.deepEqual(rules('Best man'), [
    { question: 'Entrance of the bride and groom', values: ['formal wedding party introduction'] },
    { question: 'Toast or comments', values: ['toast', 'comments'] }
  ]);
  assert.deepEqual(rules('Phone'), []);

  const row = label => questions.table().findIndex(r => r[1] === label) + 1;
  // A rule naming a question that does not exist is ignored, so the question is asked of everyone.
  questions.getRange(row('Blessing by'), 6).setValue('Blessing on food = Yes');
  assert.deepEqual(rules('Blessing by'), []);
  assert.deepEqual(missing(b, codes[0], REQUIRED), ['Blessing by']);
  // Question names in a rule are matched without regard to capitals, and ";" separates rules.
  questions.getRange(row('Blessing by'), 6).setValue('blessing on the FOOD = yes; Dinner music = Yes');
  assert.deepEqual(rules('Blessing by').map(rule => rule.question), ['Blessing on the food', 'Dinner music']);
  assert.deepEqual(missing(b, codes[0], REQUIRED), []);
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Dinner music': 'Yes' }), ['Blessing by']);

  // A follow-up of a follow-up is hidden along with its parent.
  questions.getRange(row('Blessing by'), 6).setValue('Blessing on the food = Yes');
  const next = questions.getLastRow() + 1;
  questions.getRange(next, 1, 1, 6).setValues([['', 'Blessing in which language?', 'Short answer', '', '', 'Blessing by = Uncle Joe']]);
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Blessing by': 'Uncle Joe' }), []);
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Blessing on the food': 'Yes', 'Blessing by': 'uncle joe' }), ['Blessing in which language?']);

  // Rules that point at each other do not hang; neither question is shown.
  questions.getRange(next, 1, 2, 6).setValues([
    ['', 'Loop A', 'Short answer', '', '', 'Loop B = x'],
    ['', 'Loop B', 'Short answer', '', '', 'Loop A = x']
  ]);
  assert.equal(b.save(codes[0], { ...REQUIRED, 'Loop A': 'x', 'Loop B': 'x' }).status, 'success');
});

test('a follow-up can depend on a pick-many answer', () => {
  const { b, codes } = ready('Ana & Ben');
  const questions = b.sheet('Questions');
  const next = questions.getLastRow() + 1;
  questions.getRange(next, 1, 2, 6).setValues([
    ['Extras', 'Add-ons', 'Pick many', 'Photo booth, Uplighting, Karaoke', 'Yes', ''],
    ['', 'Karaoke host', 'Short answer', '', '', 'Add-ons = Karaoke']
  ]);
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Add-ons': 'Photo booth, Uplighting' }), []);
  assert.deepEqual(missing(b, codes[0], { ...REQUIRED, 'Add-ons': 'Photo booth, Karaoke' }), ['Karaoke host']);
});

// ====== IDs, who changed what, pricing, and submitting ======

test('each person gets a short ID, and a form opens only with its code and an ID invited to it', () => {
  const { b, codes, ids, invites } = ready('Ana & Ben', 'Cara & Dev');
  // IDs come from the email when there is one, otherwise the name: two letters and two digits.
  assert.match(ids[0], /^an\d\d$/);
  invites.getRange(4, 1, 1, 2).setValues([['Eli', 'J.T.Guy@example.com']]);
  // A second person is let into Ana & Ben's form by giving their row the same code.
  invites.getRange(5, 1, 1, 3).setValues([['Ben', 'ben@example.com', codes[0]]]);
  invites.getRange(6, 1, 1, 4).setValues([['Fay', '', '', 'fay1']]);
  b.context.createInviteCodes();
  const rows = invites.table().slice(1);
  assert.deepEqual(rows.slice(0, 2).map(row => [row[CODE], row[ID]]), [[codes[0], ids[0]], [codes[1], ids[1]]]);
  assert.match(rows[2][ID], /^jt\d\d$/);
  assert.match(rows[3][ID], /^be\d\d$/);
  assert.equal(rows[3][CODE], codes[0]);
  assert.equal(rows[4][ID], 'fay1');
  assert.equal(new Set(rows.map(row => row[ID].toLowerCase())).size, 5);
  assert.equal(new Set(rows.map(row => row[CODE])).size, 4);
  assert.equal(rows[3][LINK], `https://djdayoh.github.io/wedding/?code=${codes[0]}&id=${rows[3][ID]}`);
  assert.match(b.alerts.at(-1), /Created 2 new codes\./);

  const ben = rows[3][ID];
  for (const id of [ids[0], ids[0].toUpperCase(), ` ${ben} `]) assert.equal(b.load(codes[0], id).status, 'success');
  assert.deepEqual([b.load(codes[0], ids[0]).who, b.load(codes[0], ids[0]).master, b.load(codes[0], ids[0]).name], [ids[0], false, 'Ana & Ben']);
  assert.equal(b.load(codes[0], ben).name, 'Ana & Ben');
  // Someone else's ID, a made-up one, or none at all does not open the form or save to it.
  for (const id of [ids[1], 'zz00', '', null]) {
    assert.deepEqual(b.load(codes[0], id), { status: 'invalid' });
    assert.deepEqual(b.patch(codes[0], id, { Phone: '1' }), { status: 'invalid' });
    assert.deepEqual(b.submit(codes[0], id), { status: 'invalid' });
  }
  assert.equal(b.sheet('Responses').getLastRow(), 1);

  // Opening is recorded per person; the master ID opens every form without being recorded.
  assert.ok(invites.raw()[1][OPENED] && invites.raw()[4][OPENED]);
  assert.equal(invites.raw()[2][OPENED], '');
  for (const code of codes) {
    const form = b.load(code, 'djay');
    assert.deepEqual([form.status, form.who, form.master], ['success', 'DJAY', true]);
  }
  assert.equal(invites.raw()[2][OPENED], '');
  // The master ID is a setting; without one there is no master view.
  const settings = b.sheet('Settings');
  const row = settings.table().findIndex(r => r[0] === 'Master ID') + 1;
  settings.getRange(row, 2).setValue('boss');
  assert.equal(b.load(codes[0], 'DJAY').status, 'invalid');
  assert.equal(b.load(codes[0], 'Boss').master, true);
  settings.getRange(row, 2).setValue('');
  assert.equal(b.load(codes[0], 'boss').status, 'invalid');
  assert.equal(b.load(codes[0], '').status, 'invalid');
  assert.equal(b.locked(), false);
});

test('each answer records who changed it last, and only changed answers are touched', () => {
  const { b, codes, ids, invites } = ready('Ana & Ben');
  invites.getRange(3, 1, 1, 3).setValues([['Ben', 'ben@example.com', codes[0]]]);
  b.context.createInviteCodes();
  const [ana, ben] = invites.table().slice(1).map(row => row[ID]);
  const changes = b.sheet('Changed by');
  const by = label => (changes.table()[1][column(changes, label)] || '').split(' · ')[0];

  const first = b.patch(codes[0], ana, { "Bride's name": 'Ana', "Groom's name": 'Ben', 'Event start time': '17:30' });
  assert.deepEqual(plain(first.changed), ["Bride's name", "Groom's name", 'Event start time']);
  assert.equal(first.stamp, undefined);
  assert.deepEqual([by("Bride's name"), by("Groom's name"), by('Event start time'), by('Phone')], [ana, ana, ana, '']);
  assert.match(changes.table()[1][column(changes, "Bride's name")], new RegExp(`^${ana} · [A-Z][a-z]{2} \\d{1,2}, \\d{4} \\d{1,2}:\\d{2} [AP]M$`));
  assert.deepEqual(changes.table()[1].slice(0, 2), [codes[0], 'Ana & Ben']);

  // Ben changes one answer and re-sends another unchanged: only the changed one becomes his.
  const second = b.patch(codes[0], ben, { "Groom's name": 'Benjamin', "Bride's name": 'Ana', Phone: '937-555-0100' });
  assert.deepEqual(plain(second.changed), ["Groom's name", 'Phone']);
  assert.deepEqual([by("Bride's name"), by("Groom's name"), by('Phone'), by('Event start time')], [ana, ben, ben, ana]);
  // What Ben did not send is still there.
  assert.deepEqual({ ...b.load(codes[0], ana).answers }, { "Bride's name": 'Ana', "Groom's name": 'Benjamin', Phone: '937-555-0100', 'Event start time': '17:30' });

  // The master view sees who changed what; an invited person does not.
  const mine = b.patch(codes[0], 'DJAY', { 'Event start time': '17:30', 'Event end time': '23:00', "Bride's name": 'Ana Ruiz' });
  assert.deepEqual(plain(mine.changed), ["Bride's name", 'Event end time']);
  assert.match(mine.stamp, /^DJAY · /);
  assert.deepEqual([by("Bride's name"), by('Event end time'), by('Event start time')], ['DJAY', 'DJAY', ana]);
  const seen = b.load(codes[0], 'djay').changedBy;
  assert.deepEqual(Object.keys(seen), ["Bride's name", "Groom's name", 'Phone', 'Event start time', 'Event end time']);
  assert.equal(seen.Phone.split(' · ')[0], ben);
  assert.equal(b.load(codes[0], ana).changedBy, undefined);

  // Saving with nothing different leaves the sheet as it was, saved time included.
  const responses = b.sheet('Responses');
  const snapshot = JSON.stringify([responses.raw(), changes.raw(), invites.raw()[1][SAVED]]);
  const same = b.patch(codes[0], ana, { "Bride's name": 'Ana Ruiz', Phone: ' 937-555-0100 ' });
  assert.deepEqual([same.status, plain(same.changed)], ['success', []]);
  assert.equal(b.patch(codes[0], ana, {}).status, 'success');
  assert.equal(JSON.stringify([responses.raw(), changes.raw(), invites.raw()[1][SAVED]]), snapshot);
  assert.equal(same.savedAt, mine.savedAt);

  // Each person's row shows when they last saved; the master's saves are not put on anyone's row.
  assert.ok(invites.raw()[1][SAVED] && invites.raw()[2][SAVED]);
  // An answer cleared because its question stopped showing counts as changed by whoever caused it.
  b.patch(codes[0], ana, { 'Blessing on the food': 'Yes', 'Blessing by': 'Uncle Joe' });
  assert.deepEqual(plain(b.patch(codes[0], ben, { 'Blessing on the food': 'No' }).changed), ['Blessing on the food', 'Blessing by']);
  assert.deepEqual([by('Blessing on the food'), by('Blessing by')], [ben, ben]);
  assert.equal(b.load(codes[0], ana).answers['Blessing by'], undefined);
  // Names typed as formulas stay text in this tab too.
  assert.ok(changes.raw().flat().every(value => !(value instanceof b.Formula)));
});

test('a finished form can be submitted, and a later change asks for it again', () => {
  const { b, codes, ids, invites } = ready('Ana & Ben');
  invites.getRange(3, 1, 1, 3).setValues([['Ben', '', codes[0]]]);
  b.context.createInviteCodes();
  const responses = b.sheet('Responses');
  const status = () => invites.table().slice(1).map(row => row[STATUS]);

  // An unfinished form is not accepted.
  const { Email, ...rest } = REQUIRED;
  b.save(codes[0], rest);
  assert.deepEqual(plain(b.submit(codes[0])), { status: 'incomplete', missing: ['Email'] });
  assert.equal(b.load(codes[0]).submission, 'none');
  assert.deepEqual(status(), ['1 answer still needed', '1 answer still needed']);

  b.patch(codes[0], ids[0], { Email });
  assert.deepEqual(status(), ['Complete, not submitted', 'Complete, not submitted']);
  const sent = b.submit(codes[0]);
  assert.deepEqual([sent.status, sent.submission], ['success', 'current']);
  assert.deepEqual(status(), ['Submitted', 'Submitted']);
  const row = responses.raw()[1];
  assert.ok(Object.prototype.toString.call(row[4]) === '[object Date]');
  assert.equal(row[5], ids[0]);
  const form = b.load(codes[0]);
  assert.deepEqual([form.submission, form.submittedAt], ['current', sent.submittedAt]);

  // Saving without changing anything keeps it submitted.
  assert.equal(b.patch(codes[0], ids[0], { Email }).submission, 'current');
  assert.deepEqual(status(), ['Submitted', 'Submitted']);
  // A real change, by anyone, makes it need submitting again.
  const edit = b.patch(codes[0], 'DJAY', { 'Dinner music': 'Yes' });
  assert.deepEqual([edit.submission, plain(edit.changed)], ['stale', ['Dinner music']]);
  assert.deepEqual(status(), ['Changed since submitting', 'Changed since submitting']);
  assert.equal(b.load(codes[0]).submission, 'stale');
  assert.equal(b.submit(codes[0], 'djay').submission, 'current');
  assert.equal(responses.table()[1][5], 'DJAY');
  assert.deepEqual(status(), ['Submitted', 'Submitted']);
  assert.equal(b.load(codes[0]).answers['Dinner music'], 'Yes');

  // Removing a required answer after submitting shows as unfinished.
  b.patch(codes[0], ids[0], { Email: '' });
  assert.deepEqual(status(), ['1 answer still needed', '1 answer still needed']);
  assert.equal(b.submit(codes[0]).status, 'incomplete');
  assert.equal(responses.getLastRow(), 2);
  assert.equal(b.locked(), false);
});

test('the price list comes from the Pricing tab', () => {
  const { b, codes } = ready('Ana & Ben');
  const pricing = plain(b.load(codes[0]).pricing);
  assert.deepEqual(pricing, { title: 'Pricing', note: 'Discounted rate for members and friends.', items: [
    { service: 'Package 1', price: '$425', details: '3 hours of music. Reception only.' },
    { service: 'Package 2', price: '$575', details: '3 hours of music plus wedding PA. Wedding and reception.' },
    { service: 'Each additional hour', price: '$125', details: '' },
    { service: 'Dance floor lighting', price: '$175', details: '' },
    { service: 'Venue uplighting', price: '$275', details: '' }
  ] });
  assert.equal(JSON.stringify(pricing).toLowerCase().includes('location'), false);

  // Edits, added rows, and blank rows in the tab; the title and note are settings.
  const sheet = b.sheet('Pricing');
  sheet.getRange(2, 2).setValue('450');
  sheet.getRange(8, 1, 1, 2).setValues([['Photo booth', '$300']]);
  const settings = b.sheet('Settings');
  const at = name => settings.table().findIndex(row => row[0] === name) + 1;
  settings.getRange(at('Pricing title'), 2).setValue('2027 rates');
  settings.getRange(at('Pricing note'), 2).setValue('');
  const next = plain(b.load(codes[0]).pricing);
  assert.deepEqual([next.title, next.note, next.items.length], ['2027 rates', '', 6]);
  assert.deepEqual([next.items[0].price, next.items[5]], ['450', { service: 'Photo booth', price: '$300', details: '' }]);
  // An emptied tab simply shows no price list.
  for (let row = 2; row <= 8; row++) sheet.getRange(row, 1, 1, 3).setValues([['', '', '']]);
  assert.deepEqual(plain(b.load(codes[0]).pricing.items), []);
});

test('a script that is not attached to the sheet finds it through its SPREADSHEET_ID property', () => {
  // With no property, running setup says exactly what to do, and the form reports itself unavailable.
  const lost = createBackend({ attached: false });
  assert.throws(() => lost.context.setup(), /add a script property named SPREADSHEET_ID/);
  assert.deepEqual(lost.load('ABCDE-FGHJK', 'jt24'), { status: 'error', message: 'The form is unavailable right now.', reason: 'no-spreadsheet' });
  assert.deepEqual(lost.save('ABCDE-FGHJK', 'jt24', {}), { status: 'error', message: 'Could not save right now. Please try again.', reason: 'no-spreadsheet' });
  assert.equal(lost.locked(), false);

  // The property can hold the sheet's whole link or just its ID.
  for (const value of [`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?gid=0#gid=0`, ` ${SHEET_ID} `]) {
    const b = createBackend({ attached: false, properties: { SPREADSHEET_ID: value } });
    b.context.setup();
    assert.match(b.logs.at(-1), /tabs are ready/);
    const invites = b.sheet('Invites');
    // Run from the editor there is no pop-up, so messages go to the execution log.
    b.context.createInviteCodes();
    assert.match(b.logs.at(-1), /Type a name/);
    invites.getRange(2, 1, 1, 2).setValues([['Ana & Ben', 'ana@example.com']]);
    b.context.createInviteCodes();
    assert.match(b.logs.at(-1), /Created 1 new code\./);
    assert.equal(b.alerts.length, 0);
    const [, , code, id] = invites.table()[1];
    assert.equal(b.load(code, id).status, 'success');
    assert.equal(b.save(code, id, { "Bride's name": 'Ana' }).status, 'success');
    assert.equal(b.load(code, 'DJAY').answers["Bride's name"], 'Ana');
    assert.deepEqual(b.load('ABCDE-FGHJK', 'zz00'), { status: 'invalid' });
  }
  // A property pointing at some other file fails as an error rather than touching anything.
  const wrong = createBackend({ attached: false, properties: { SPREADSHEET_ID: 'not-the-sheet' } });
  assert.throws(() => wrong.context.setup(), /could not be opened .*same Google account/);
  assert.equal(wrong.load('ABCDE-FGHJK', 'jt24').reason, 'cannot-open-spreadsheet');
  assert.equal(wrong.submit('ABCDE-FGHJK', 'jt24').reason, 'cannot-open-spreadsheet');
});
