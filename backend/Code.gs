/**
 * Wedding form backend.
 *
 * Paste this into the Apps Script project bound to the wedding spreadsheet
 * (Extensions → Apps Script). Setup steps are in backend/README.md.
 *
 * Tabs it manages:
 *   Invites     one row per person, with the form's code, that person's ID, and their link
 *   Questions   the form itself; edit rows here to change what is asked
 *   Settings    page title, welcome text, the master ID, and the link to the form page
 *   Pricing     the price list shown on the form
 *   Responses   one row per code, updated every time someone saves
 *   Changed by  the same layout as Responses; each cell says who last changed that answer
 */

const SHEETS = { invites: 'Invites', questions: 'Questions', settings: 'Settings', pricing: 'Pricing', responses: 'Responses', changes: 'Changed by' };

// Column order in these tabs is fixed. Add your own columns to the right of Invites.
const INVITE_HEADERS = ['Name', 'Email', 'Code', 'ID', 'Link', 'Opened', 'Last saved', 'Status', 'My link'];
const INVITE = { name: 0, email: 1, code: 2, id: 3, link: 4, opened: 5, saved: 6, status: 7, mine: 8 };
const RESPONSE_HEADERS = ['Code', 'Name', 'First saved', 'Last saved', 'Submitted', 'Submitted by'];
const RESPONSE = { code: 0, name: 1, first: 2, saved: 3, submitted: 4, submittedBy: 5 };
const CHANGE_HEADERS = ['Code', 'Name'];
const PRICING_HEADERS = ['Service', 'Price', 'Details'];
const QUESTION_HEADERS = ['Section', 'Question', 'Type', 'Options', 'Optional', 'Show only if', 'Help text'];

// No I, O, 0, or 1, so a code read aloud or typed by hand is unambiguous.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const QUESTION_TYPES = {
  'short answer': 'text', 'paragraph': 'long', 'email': 'email', 'phone': 'phone',
  'date': 'date', 'time': 'time', 'number': 'number', 'song': 'song',
  'yes / no': 'choice', 'pick one': 'choice', 'pick many': 'multi', 'name pairs': 'pairs', 'note': 'note'
};

const NO_PREFERENCE = 'No preference';

// A "Name pairs" question opens with this many numbered pairs and lets people add up to the most.
const PAIR_ROWS = { start: 3, max: 7 };

const DEFAULT_SETTINGS = [
  ['Business name', 'Sonic Wave'],
  ['Page title', 'Wedding Reception Form'],
  ['Welcome message',
    'We will work very closely with your photographer and videographer to ensure that all your formal events are caught on film. ' +
    'This also allows us to act like a director so that we can lead through the formalities in a smooth and efficient way.\n' +
    'Most people know the basics of a wedding reception, but the list of reception highlights below will help you choose which events to include in yours.\n' +
    'Fill in what you know now and save. You can come back to this same link any time to add or change answers.'],
  ['Thank-you message', 'Thank you! Your form has been submitted. If anything changes, come back to this same link, update your answers, and submit again.'],
  ['Contact info', ''],
  ['Tagline', 'From the first dance to the last song: Music services for dances, parties, and wedding receptions.'],
  ['Form link', 'https://djdayoh.github.io/wedding/'],
  // This ID opens every form. It is your own view of each one.
  ['Master ID', 'DJAY'],
  ['Pricing title', 'Pricing'],
  ['Pricing note', 'Discounted rate for members and friends.']
];

// Service, Price, Details. Shown on the form as written; edit the Pricing tab to change it.
const DEFAULT_PRICING = [
  ['Package 1', '$425', '3 hours of music. Reception only.'],
  ['Package 2', '$575', '3 hours of music plus wedding PA. Wedding and reception.'],
  ['Each additional hour', '$125', ''],
  ['Dance floor lighting', '$175', ''],
  ['Venue uplighting', '$275', '']
];

// "Show only if" conditions for follow-up questions.
const CEREMONY = 'Will there be a wedding or ring ceremony? = Yes';
const FORMAL = 'Entrance of the bride and groom = Formal wedding party introduction';
const FORMAL_OR_TOAST = FORMAL + '\nToast or comments = Toast, Comments';
// Every question is required unless its Optional column says Yes. A Song question offers a
// "No preference" button only when its Options cell says "No preference".
// Section, Question, Type, Options, Optional, Show only if, Help text
const DEFAULT_QUESTIONS = [
  ['General information', "Bride's name", 'Short answer', '', '', '', ''],
  ['', "Groom's name", 'Short answer', '', '', '', ''],
  ['', 'Phone', 'Phone', '', '', '', ''],
  ['', 'Email', 'Email', '', '', '', ''],
  ['', 'Wedding reception date', 'Date', '', '', '', ''],
  ['', 'Event start time', 'Time', '', '', '', 'When our services should begin. Use the start of your first event, whether that is the ceremony or the reception. Only include events where our services are needed.'],
  ['', 'Event end time', 'Time', '', '', '', 'When the music ends for the night.'],
  ['', 'Will there be a wedding or ring ceremony?', 'Yes / No', '', '', '', ''],
  ['', 'Ceremony start time', 'Time', '', '', CEREMONY, ''],
  ['', 'Reception start time', 'Time', '', '', '', 'When the reception itself begins.'],
  ['', 'Location name and address', 'Paragraph', '', '', '', ''],
  ['', 'Estimated number of guests', 'Number', '', 'Yes', '', ''],
  ['', 'Contact person', 'Short answer', '', '', '', 'Who should we find on the day if we have a question?'],

  ['Wedding or ring ceremony', 'Entrance music for the bride and groom', 'Song', 'No preference', '', CEREMONY, ''],
  ['', 'Exit music from the wedding area for the bride and groom', 'Song', 'No preference', '', CEREMONY, ''],
  ['', 'Prelude wedding music', 'Yes / No', '', '', CEREMONY, 'Played 10–20 minutes before the wedding while guests are being seated.'],
  ['', 'Other ceremony notes', 'Paragraph', '', 'Yes', CEREMONY, 'Anything else we should know about the ceremony.'],

  ['Introductions and toasts', 'Entrance of the bride and groom', 'Pick one', 'Formal wedding party introduction, Only introductions of the bride and groom', 'Yes', '', ''],
  ['', 'Toast or comments', 'Pick one', 'Toast, Comments, No toast or comments', '', '', 'Usually made by the Best Man, Maid of Honor, or a family member.'],
  ['', 'Write names the way you want them announced.', 'Note', '', '', '', ''],
  ['', 'Parents of the bride', 'Short answer', '', '', '', ''],
  ['', 'Parents of the groom', 'Short answer', '', '', '', ''],
  ['', 'Flower girl & ring bearer', 'Short answer', '', 'Yes', FORMAL, ''],
  ['', 'Bridesmaids & groomsmen', 'Name pairs', 'Bridesmaid, Groomsman', '', FORMAL, 'In the order they will be announced. Leave a box empty if someone walks in alone.'],
  ['', 'Maid/Matron of honor', 'Short answer', '', '', FORMAL_OR_TOAST, ''],
  ['', 'Best man', 'Short answer', '', '', FORMAL_OR_TOAST, ''],
  ['', 'Bride & groom', 'Short answer', '', '', '', 'How you would like to be announced.'],
  ['', 'Other introduction and toast notes', 'Paragraph', '', 'Yes', '', 'Anything else we should know about the introductions or toasts.'],

  ['Reception and dinner', 'Receiving line', 'Yes / No', '', '', '', 'The two of you, often with your parents, line up to greet each guest, usually as they arrive at the reception.'],
  ['', 'Type of meal', 'Pick one', 'Dinner, Cocktail hour, Both', '', '', 'A cocktail hour is a social hour before the meal, usually with drinks and hors d\'oeuvres, often while photos are being taken.'],
  ['', 'Cocktail hour start time', 'Time', '', '', 'Type of meal = Cocktail hour, Both', ''],
  ['', 'Music during cocktail hour', 'Yes / No', '', '', 'Type of meal = Cocktail hour, Both', 'Background music while your guests mingle.'],
  ['', 'Blessing on the food', 'Yes / No', '', '', '', ''],
  ['', 'Blessing by', 'Short answer', '', '', 'Blessing on the food = Yes', ''],
  ['', 'Dinner music', 'Yes / No', '', '', '', 'Background music during the meal.'],

  ['Formal and reception events', 'Bride and groom first dance', 'Yes / No', '', '', '', ''],
  ['', 'First dance song', 'Song', '', '', 'Bride and groom first dance = Yes', ''],
  ['', 'Father / daughter dance', 'Yes / No', '', 'Yes', '', ''],
  ['', 'Father / daughter dance song', 'Song', '', '', 'Father / daughter dance = Yes', ''],
  ['', 'Mother / son dance', 'Yes / No', '', 'Yes', '', ''],
  ['', 'Mother / son dance song', 'Song', '', '', 'Mother / son dance = Yes', ''],
  ['', 'Dollar dance', 'Yes / No', '', 'Yes', '', ''],
  ['', 'Cutting of the cake', 'Yes / No', '', '', '', ''],
  ['', 'Cake cutting song', 'Song', 'No preference', '', 'Cutting of the cake = Yes', ''],
  ['', 'Bouquet toss', 'Yes / No', '', '', '', ''],
  ['', 'Bouquet toss song', 'Song', 'No preference', '', 'Bouquet toss = Yes', ''],
  ['', 'Removal and tossing of garter', 'Yes / No', '', '', '', ''],
  ['', 'Garter song', 'Song', 'No preference', '', 'Removal and tossing of garter = Yes', ''],
  ['', 'Special last song of the event', 'Yes / No', '', '', '', ''],
  ['', 'Last song', 'Song', 'No preference', '', 'Special last song of the event = Yes', ''],
  ['', 'DJ lights', 'Yes / No', '', '', '', ''],

  ['Additional comments', 'Additional comments', 'Paragraph', '', 'Yes', '', 'Anything else we should know about your day.']
];

// ====== Web app endpoints ======

function doGet(e) {
  const params = (e && e.parameter) || {};
  if (params.action !== 'load') return json_({ status: 'error', message: 'Unknown action' });
  try {
    return json_(loadForm_(params));
  } catch (err) {
    console.error('load failed: ' + err);
    return json_({ status: 'error', message: 'The form is unavailable right now.', reason: failureReason_(err) });
  }
}

function doPost(e) {
  const params = (e && e.parameter) || {};
  const action = params.action === 'save' ? saveResponse_ : params.action === 'submit' ? submitForm_ : null;
  if (!action) return json_({ status: 'error', message: 'Unknown action' });
  const lock = LockService.getScriptLock();
  try {
    // Reading a form's row and writing it back must not interleave with another save.
    lock.waitLock(20000);
    return json_(action(params));
  } catch (err) {
    console.error(params.action + ' failed: ' + err);
    return json_({ status: 'error', message: 'Could not save right now. Please try again.', reason: failureReason_(err) });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

// A short word for why a request failed, so a setup problem can be told apart from a passing
// fault without opening the execution log. The full error stays in the log.
function failureReason_(err) {
  if (err && err.reason) return err.reason;
  return /permission|authori[sz]/i.test(String(err)) ? 'not-authorized' : 'unexpected';
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

// Nothing is returned without a code and an ID that goes with it.
function loadForm_(params) {
  const book = book_();
  const settings = readSettings_(book);
  const code = normalizeCode_(params.code);
  const invite = findInvite_(book, code, normalizeId_(params.id), settings);
  if (!invite) return { status: 'invalid' };

  const questions = readQuestions_(book);
  const saved = readResponse_(book, code, questions);
  if (invite.row && !invite.opened) invite.sheet.getRange(invite.row, INVITE.opened + 1).setValue(new Date());
  const result = {
    status: 'success',
    name: invite.name,
    who: invite.who,
    master: invite.master,
    settings: {
      business: settings['business name'] || '',
      title: settings['page title'] || '',
      welcome: settings['welcome message'] || '',
      thanks: settings['thank-you message'] || '',
      contact: settings['contact info'] || '',
      tagline: settings['tagline'] || ''
    },
    pricing: readPricing_(book, settings),
    questions: questions,
    answers: saved.answers,
    savedAt: isoTime_(saved.savedAt),
    submission: submissionState_(saved.submittedAt, saved.savedAt),
    submittedAt: isoTime_(saved.submittedAt),
    // Lets the page confirm a save whose reply it could not read.
    saveId: CacheService.getScriptCache().get('save:' + code) || ''
  };
  // Who last changed each answer is sent only for the master ID. The page does not show it;
  // the Changed by tab is where to look.
  if (invite.master) result.changedBy = readChanges_(book, code, questions);
  return result;
}

// The page sends only the answers that were changed; everything else stays as it is in the sheet.
function saveResponse_(params) {
  const book = book_();
  const code = normalizeCode_(params.code);
  const invite = findInvite_(book, code, normalizeId_(params.id), readSettings_(book));
  if (!invite) return { status: 'invalid' };

  let submitted = null;
  try { submitted = JSON.parse(params.answers); } catch (err) {}
  if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) {
    return { status: 'error', message: 'Missing answers' };
  }

  // Only current questions are stored; anything else the client sends is ignored.
  const everything = readQuestions_(book);
  const before = readResponse_(book, code, everything);
  const answers = {};
  everything.forEach(function (q) {
    if (q.type === 'note') return;
    answers[q.label] = Object.prototype.hasOwnProperty.call(submitted, q.label)
      ? cleanAnswer_(q, submitted[q.label]) : (before.stored[q.label] || '');
  });
  const state = checkAnswers_(everything, answers);
  const changed = state.questions.filter(function (q) {
    return answers[q.label] !== (before.stored[q.label] || '');
  }).map(function (q) { return q.label; });

  // People save one section at a time, so an unfinished form is saved as it stands.
  let savedAt = before.savedAt;
  let stamp = '';
  if (changed.length) {
    savedAt = new Date();
    // A change made after the form was submitted has to count as later than the submission.
    if (before.submittedAt && savedAt.getTime() <= before.submittedAt.getTime()) savedAt = new Date(before.submittedAt.getTime() + 1);
    stamp = invite.who + ' · ' + Utilities.formatDate(savedAt, book.getSpreadsheetTimeZone(), 'MMM d, yyyy h:mm a');
    writeResponse_(book, invite, state.questions, answers, savedAt);
    writeChanges_(book, invite, state.questions, changed, stamp);
    if (invite.row) invite.sheet.getRange(invite.row, INVITE.saved + 1).setValue(savedAt);
  }
  const submission = submissionState_(before.submittedAt, savedAt);
  setStatus_(invite, state.missing, submission);
  if (/^[a-zA-Z0-9]{8,64}$/.test(String(params.saveId || ''))) {
    CacheService.getScriptCache().put('save:' + code, params.saveId, 21600);
  }
  SpreadsheetApp.flush();
  const result = { status: 'success', savedAt: isoTime_(savedAt), missing: state.missing, changed: changed, submission: submission };
  if (invite.master) result.stamp = stamp;
  return result;
}

// "Submit Form": marks a finished form as final. A later change makes it unsubmitted again.
function submitForm_(params) {
  const book = book_();
  const code = normalizeCode_(params.code);
  const invite = findInvite_(book, code, normalizeId_(params.id), readSettings_(book));
  if (!invite) return { status: 'invalid' };

  const everything = readQuestions_(book);
  const before = readResponse_(book, code, everything);
  const answers = {};
  everything.forEach(function (q) { if (q.type !== 'note') answers[q.label] = before.stored[q.label] || ''; });
  const state = checkAnswers_(everything, answers);
  if (state.missing.length) {
    setStatus_(invite, state.missing, 'none');
    return { status: 'incomplete', missing: state.missing };
  }

  let now = new Date();
  if (before.savedAt && now.getTime() < before.savedAt.getTime()) now = before.savedAt;
  // A form with nothing required can be submitted before anything was saved.
  if (!before.row) writeResponse_(book, invite, state.questions, answers, now);
  const sheet = book.getSheetByName(SHEETS.responses);
  const row = responseRow_(sheet, code);
  sheet.getRange(row, RESPONSE.submittedBy + 1).setNumberFormat('@');
  sheet.getRange(row, RESPONSE.submitted + 1, 1, 2).setValues([[now, asText_(invite.who)]]);
  setStatus_(invite, [], 'current');
  SpreadsheetApp.flush();
  return { status: 'success', submittedAt: now.toISOString(), submission: 'current' };
}

// Blanks the answers of follow-ups that are not showing and lists the required ones still unanswered.
function checkAnswers_(everything, answers) {
  const shown = visibility_(everything, answers);
  const missing = [];
  const questions = [];
  everything.forEach(function (q, index) {
    if (q.type === 'note') return;
    questions.push(q);
    // A follow-up that is not showing is stored blank and is never required.
    if (!shown[index]) answers[q.label] = '';
    else if (q.required && !answers[q.label]) missing.push(q.label);
  });
  return { questions: questions, missing: missing };
}

// 'none' = never submitted, 'current' = submitted and unchanged since, 'stale' = changed after submitting.
function submissionState_(submittedAt, savedAt) {
  if (!submittedAt) return 'none';
  return savedAt && savedAt.getTime() > submittedAt.getTime() ? 'stale' : 'current';
}

// The Status column of every Invites row that shares this form's code.
function setStatus_(invite, missing, submission) {
  const text = missing.length ? missing.length + (missing.length === 1 ? ' answer' : ' answers') + ' still needed'
    : submission === 'current' ? 'Submitted'
    : submission === 'stale' ? 'Changed since submitting' : 'Complete, not submitted';
  invite.rows.forEach(function (row) { invite.sheet.getRange(row, INVITE.status + 1).setValue(text); });
}

function isoTime_(value) {
  return value ? value.toISOString() : '';
}

function dateOrNull_(value) {
  return Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime()) ? value : null;
}

// ====== Sheet reading and writing ======

// The spreadsheet this script works on. A script opened from the sheet's own
// Extensions → Apps Script menu is attached to it and needs nothing more. A script created
// on its own at script.google.com is pointed at the sheet with a script property named
// SPREADSHEET_ID (Project Settings → Script properties) holding the sheet's link or ID.
function book_() {
  const attached = SpreadsheetApp.getActiveSpreadsheet();
  if (attached) return attached;
  const saved = String(PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || '').trim();
  const fromLink = /\/d\/([\w-]+)/.exec(saved);
  const id = fromLink ? fromLink[1] : saved;
  if (!id) {
    throw setupProblem_('no-spreadsheet', 'This script is not attached to a spreadsheet. In Project Settings, add a script property named SPREADSHEET_ID and paste your spreadsheet\'s link as its value.');
  }
  try {
    return SpreadsheetApp.openById(id);
  } catch (err) {
    throw setupProblem_('cannot-open-spreadsheet', 'The spreadsheet in the SPREADSHEET_ID script property could not be opened (' + err.message + '). ' +
      'Check that the property holds this spreadsheet\'s link, and that the spreadsheet belongs to the same Google account as this script.');
  }
}

function setupProblem_(reason, message) {
  const problem = new Error(message);
  problem.reason = reason;
  return problem;
}

// A message for whoever ran a menu item or function. It pops up in the spreadsheet when the
// script is attached to one; run from the Apps Script editor, it goes to the execution log.
function tell_(message) {
  try {
    SpreadsheetApp.getUi().alert(message);
  } catch (err) {
    console.log(message);
  }
}

function normalizeCode_(value) {
  return String(value == null ? '' : value).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeId_(value) {
  return String(value == null ? '' : value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

// A form is opened with its code plus the ID of someone invited to it. Rows that share a
// code share one form. The master ID from Settings opens every form.
function findInvite_(book, code, id, settings) {
  if (code.length < 4 || !id) return null;
  const sheet = book.getSheetByName(SHEETS.invites);
  if (!sheet) return null;
  const cell = function (row, column) { return String(row[column] || '').trim(); };
  const masterId = String(settings['master id'] || '').trim();
  const found = { sheet: sheet, code: '', name: '', rows: [], row: 0, who: '', master: false, opened: true };
  const rows = sheet.getDataRange().getDisplayValues();
  for (let i = 1; i < rows.length; i++) {
    if (normalizeCode_(rows[i][INVITE.code]) !== code) continue;
    if (!found.rows.length) found.code = cell(rows[i], INVITE.code);
    if (!found.name) found.name = cell(rows[i], INVITE.name);
    found.rows.push(i + 1);
    if (!found.row && normalizeId_(rows[i][INVITE.id]) === id) {
      found.row = i + 1;
      found.who = cell(rows[i], INVITE.id);
      found.opened = Boolean(rows[i][INVITE.opened]);
    }
  }
  if (!found.rows.length) return null;
  if (normalizeId_(masterId) === id) {
    found.master = true;
    found.who = found.who || masterId;
  }
  return found.who ? found : null;
}

function readSettings_(book) {
  const settings = {};
  const sheet = book.getSheetByName(SHEETS.settings);
  if (!sheet) return settings;
  sheet.getDataRange().getDisplayValues().slice(1).forEach(function (row) {
    const key = row[0].trim().toLowerCase();
    if (key) settings[key] = String(row[1] || '').trim();
  });
  return settings;
}

// The price list shown on the form. Edit the Pricing tab to change it.
function readPricing_(book, settings) {
  const sheet = book.getSheetByName(SHEETS.pricing);
  const items = [];
  if (sheet) {
    sheet.getDataRange().getDisplayValues().slice(1).forEach(function (row) {
      const service = String(row[0] || '').trim();
      if (service) items.push({ service: service, price: String(row[1] || '').trim(), details: String(row[2] || '').trim() });
    });
  }
  return { title: settings['pricing title'] || 'Pricing', note: settings['pricing note'] || '', items: items };
}

function readQuestions_(book) {
  const sheet = book.getSheetByName(SHEETS.questions);
  if (!sheet) return [];
  const seen = Object.create(null); // lower-cased question text → the text as written
  const questions = [];
  let section = '';
  sheet.getDataRange().getDisplayValues().slice(1).forEach(function (row) {
    // A blank Section cell continues the section above it.
    if (row[0].trim()) section = row[0].trim();
    const label = String(row[1] || '').trim();
    if (!label) return;
    const typeName = String(row[2] || '').trim().toLowerCase();
    let type = QUESTION_TYPES[typeName] || 'text';
    const showIf = parseShowIf_(row[5]);
    if (type === 'note') {
      questions.push({ section: section, type: 'note', label: label, showIf: showIf });
      return;
    }
    // Answers are stored under the question text, so a repeated question is skipped.
    if (seen[label.toLowerCase()]) return;
    seen[label.toLowerCase()] = label;
    let options = typeName === 'yes / no' ? ['Yes', 'No'] :
      String(row[3] || '').split(/[,\n]/).map(function (o) { return o.trim(); }).filter(Boolean);
    // A Song question offers "No preference" only when its Options cell says so.
    const noPreference = type === 'song' && options.some(function (o) { return o.toLowerCase() === NO_PREFERENCE.toLowerCase(); });
    if (type === 'pairs') {
      // The two options name each side of a pair. ":" and "|" are kept out because they
      // separate the names in the saved cell.
      options = options.map(function (o) { return o.replace(/[:|]/g, ' ').replace(/\s+/g, ' ').trim(); }).filter(Boolean).slice(0, 2);
      if (options.length < 2) options = ['Bridesmaid', 'Groomsman'];
    } else if (type !== 'choice' && type !== 'multi') options = [];
    else if (!options.length) type = 'text';
    const question = {
      section: section, type: type, label: label, options: options,
      required: !/^(yes|y|true|x)$/i.test(String(row[4] || '').trim()),
      showIf: showIf,
      help: String(row[6] || '').trim()
    };
    if (type === 'pairs') { question.start = PAIR_ROWS.start; question.max = PAIR_ROWS.max; }
    if (type === 'song') question.noPreference = noPreference;
    questions.push(question);
  });
  // A condition naming a question that does not exist is dropped, so a typo shows the
  // question to everyone instead of hiding it from everyone.
  questions.forEach(function (q) {
    q.showIf = q.showIf.filter(function (rule) {
      const key = rule.question.toLowerCase();
      if (!seen[key]) return false;
      rule.question = seen[key];
      return true;
    });
  });
  return questions;
}

// "Cutting of the cake = Yes" → { question, values }. One condition per line (or separated
// by semicolons); the question shows when any of them is met.
function parseShowIf_(text) {
  return String(text || '').split(/[\n;]/).map(function (line) {
    const at = line.indexOf('=');
    if (at === -1) return null;
    const question = line.slice(0, at).trim();
    const values = line.slice(at + 1).split(',').map(function (v) { return v.trim().toLowerCase(); }).filter(Boolean);
    return question && values.length ? { question: question, values: values } : null;
  }).filter(Boolean);
}

// For each question, whether it is showing given these answers. wedding.js has the same logic.
function visibility_(questions, answers) {
  const indexOf = {};
  questions.forEach(function (q, i) { if (q.type !== 'note') indexOf[q.label] = i; });
  const state = [];
  function shown(i) {
    const q = questions[i];
    if (!q.showIf.length) return true;
    if (state[i] !== undefined) return state[i];
    state[i] = false; // conditions that loop back on themselves count as not showing
    state[i] = q.showIf.some(function (rule) {
      const source = indexOf[rule.question];
      if (source === undefined || !shown(source)) return false;
      const answer = String(answers[rule.question] || '').toLowerCase();
      const given = questions[source].type === 'multi' ? answer.split(',').map(function (v) { return v.trim(); }) : [answer.trim()];
      return rule.values.some(function (v) { return given.indexOf(v) !== -1; });
    });
    return state[i];
  }
  return questions.map(function (q, i) { return shown(i); });
}

function cleanAnswer_(question, raw) {
  if (question.type === 'pairs') return pairsForSheet_(question, raw);
  const text = typeof raw === 'string' ? raw : '';
  if (question.type === 'multi') {
    const picked = text.split(',').map(function (part) { return part.trim(); });
    return question.options.filter(function (option) { return picked.indexOf(option) !== -1; }).join(', ');
  }
  let value = text.replace(/\r\n?/g, '\n').trim();
  if (question.type === 'choice') return question.options.indexOf(value) !== -1 ? value : '';
  if (question.type === 'long') return value.slice(0, 5000);
  value = value.replace(/\s+/g, ' ').slice(0, 500);
  if (question.type === 'song' && value.toLowerCase() === NO_PREFERENCE.toLowerCase()) return question.noPreference ? NO_PREFERENCE : '';
  return value;
}

// Paired names travel to and from the page as [[first, second], …] and sit in one cell, a
// pair per line: "Bridesmaid #1: Cara Diaz | Groomsman #1: Dev Shah". Either name may be blank.
function pairsForSheet_(question, raw) {
  const name = function (value) {
    return (typeof value === 'string' ? value : '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim().slice(0, 100);
  };
  const pairs = (Array.isArray(raw) ? raw : []).slice(0, PAIR_ROWS.max).map(function (pair) {
    return Array.isArray(pair) ? [name(pair[0]), name(pair[1])] : ['', ''];
  });
  // Empty pairs at the end are dropped; one in the middle is kept so the numbering holds.
  while (pairs.length && !pairs[pairs.length - 1][0] && !pairs[pairs.length - 1][1]) pairs.pop();
  return pairs.map(function (pair, i) {
    return pair.map(function (value, side) {
      return question.options[side] + ' #' + (i + 1) + ':' + (value ? ' ' + value : '');
    }).join(' | ');
  }).join('\n');
}

function pairsForPage_(text) {
  return String(text).split('\n').filter(function (line) { return line.trim(); }).slice(0, PAIR_ROWS.max).map(function (line) {
    const match = /^[^:|]*:\s*(.*?)\s*\|[^:|]*:\s*(.*)$/.exec(line);
    // A line edited by hand into some other shape is kept whole instead of being lost.
    return match ? [match[1], match[2].trim()] : [line.trim(), ''];
  });
}

// The sheet shows "5:30 PM"; the page's time picker needs "17:30".
function timeForSheet_(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return value;
  const hour = Number(match[1]);
  return (hour % 12 || 12) + ':' + match[2] + (hour < 12 ? ' AM' : ' PM');
}

function timeForPage_(value) {
  const match = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]) % 12 + (match[3] === 'PM' ? 12 : 0);
  return (hour < 10 ? '0' : '') + hour + ':' + match[2];
}

// A leading apostrophe makes Sheets store the value as text instead of running it as a formula.
function asText_(value) {
  return typeof value === 'string' && /^[=+\-@']/.test(value) ? "'" + value : value;
}

function responseRow_(sheet, code) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  const codes = sheet.getRange(1, 1, lastRow, 1).getDisplayValues();
  for (let i = 1; i < codes.length; i++) {
    if (normalizeCode_(codes[i][0]) === code) return i + 1;
  }
  return 0;
}

// A form's saved answers. "stored" holds each answer as the save logic compares it;
// "answers" is the same thing in the shape the page works with.
function readResponse_(book, code, questions) {
  const result = { row: 0, answers: {}, stored: {}, savedAt: null, submittedAt: null };
  const sheet = book.getSheetByName(SHEETS.responses);
  if (!sheet) return result;
  result.row = responseRow_(sheet, code);
  if (!result.row) return result;

  const fixed = RESPONSE_HEADERS.length;
  const width = Math.max(sheet.getLastColumn(), fixed);
  const headers = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
  const shown = sheet.getRange(result.row, 1, 1, width).getDisplayValues()[0];
  questions.forEach(function (q) {
    if (q.type === 'note') return;
    const column = headers.indexOf(q.label, fixed);
    if (column === -1 || shown[column] === '') return;
    result.stored[q.label] = q.type === 'time' ? timeForPage_(shown[column]) : shown[column];
    result.answers[q.label] = q.type === 'pairs' ? pairsForPage_(shown[column]) : result.stored[q.label];
  });
  const times = sheet.getRange(result.row, 1, 1, fixed).getValues()[0];
  result.savedAt = dateOrNull_(times[RESPONSE.saved]);
  result.submittedAt = dateOrNull_(times[RESPONSE.submitted]);
  return result;
}

// Who last changed each answer, as "jt24 · Nov 26, 2026 3:47 PM".
function readChanges_(book, code, questions) {
  const changes = {};
  const sheet = book.getSheetByName(SHEETS.changes);
  const row = sheet ? responseRow_(sheet, code) : 0;
  if (!row) return changes;
  const fixed = CHANGE_HEADERS.length;
  const width = Math.max(sheet.getLastColumn(), fixed);
  const headers = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
  const shown = sheet.getRange(row, 1, 1, width).getDisplayValues()[0];
  questions.forEach(function (q) {
    if (q.type === 'note') return;
    const column = headers.indexOf(q.label, fixed);
    if (column !== -1 && shown[column] !== '') changes[q.label] = shown[column];
  });
  return changes;
}

// Finds (or makes room for) a form's row in a tab that has one column per question after
// its fixed columns. A new or renamed question gets its own column; older columns are never removed.
function openRow_(sheet, fixed, questions, code) {
  const startWidth = Math.max(sheet.getLastColumn(), fixed);
  const headers = sheet.getRange(1, 1, 1, startWidth).getDisplayValues()[0];
  questions.forEach(function (q) {
    if (headers.indexOf(q.label, fixed) === -1) headers.push(q.label);
  });
  let row = responseRow_(sheet, code);
  const isNew = !row;
  if (isNew) row = sheet.getLastRow() + 1;
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), row - sheet.getMaxRows());
  if (headers.length > sheet.getMaxColumns()) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  if (headers.length > startWidth) {
    sheet.getRange(1, startWidth + 1, 1, headers.length - startWidth)
      .setNumberFormat('@').setFontWeight('bold')
      .setValues([headers.slice(startWidth).map(asText_)]);
  }
  const values = isNew ? headers.map(function () { return ''; })
    : sheet.getRange(row, 1, 1, headers.length).getValues()[0];
  return { headers: headers, row: row, values: values };
}

// Plain-text cells keep dates, phone numbers, and leading zeros exactly as typed.
function storeRow_(sheet, fixed, at) {
  sheet.getRange(at.row, 1, 1, 2).setNumberFormat('@');
  if (at.headers.length > fixed) sheet.getRange(at.row, fixed + 1, 1, at.headers.length - fixed).setNumberFormat('@');
  sheet.getRange(at.row, 1, 1, at.headers.length).setValues([at.values.map(asText_)]);
}

function writeResponse_(book, invite, questions, answers, now) {
  const sheet = sheetWithHeader_(book, SHEETS.responses, RESPONSE_HEADERS);
  const fixed = RESPONSE_HEADERS.length;
  const at = openRow_(sheet, fixed, questions, normalizeCode_(invite.code));
  at.values[RESPONSE.code] = invite.code;
  at.values[RESPONSE.name] = invite.name;
  at.values[RESPONSE.first] = at.values[RESPONSE.first] || now;
  at.values[RESPONSE.saved] = now;
  const types = {};
  questions.forEach(function (q) { types[q.label] = q.type; });
  for (let i = fixed; i < at.headers.length; i++) {
    const label = at.headers[i];
    if (!Object.prototype.hasOwnProperty.call(types, label)) continue;
    at.values[i] = types[label] === 'time' ? timeForSheet_(answers[label]) : answers[label];
  }
  storeRow_(sheet, fixed, at);
}

// The "Changed by" tab mirrors Responses: same row per form, same column per question, and
// each cell names who last changed that answer. Only the answers that changed are touched.
function writeChanges_(book, invite, questions, changed, stamp) {
  const sheet = sheetWithHeader_(book, SHEETS.changes, CHANGE_HEADERS);
  const fixed = CHANGE_HEADERS.length;
  const at = openRow_(sheet, fixed, questions, normalizeCode_(invite.code));
  at.values[0] = invite.code;
  at.values[1] = invite.name;
  changed.forEach(function (label) {
    const column = at.headers.indexOf(label, fixed);
    if (column !== -1) at.values[column] = stamp;
  });
  storeRow_(sheet, fixed, at);
}

function sheetWithHeader_(book, name, headers) {
  let sheet = book.getSheetByName(name);
  if (!sheet) sheet = book.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// ====== Spreadsheet menu ======

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Wedding form')
    .addItem('Create codes and IDs', 'createInviteCodes')
    .addItem('Set up sheets', 'setup')
    .addToUi();
}

// Safe to run again: it adds anything missing and never overwrites what is already there.
function setup() {
  const book = book_();
  const invites = sheetWithHeader_(book, SHEETS.invites, INVITE_HEADERS);
  invites.setColumnWidth(INVITE.name + 1, 200);
  invites.setColumnWidth(INVITE.email + 1, 220);
  invites.setColumnWidth(INVITE.link + 1, 460);
  invites.setColumnWidth(INVITE.status + 1, 200);
  invites.setColumnWidth(INVITE.mine + 1, 460);

  const questions = sheetWithHeader_(book, SHEETS.questions, QUESTION_HEADERS);
  if (questions.getLastRow() < 2) {
    questions.getRange(2, 1, DEFAULT_QUESTIONS.length, QUESTION_HEADERS.length)
      .setNumberFormat('@').setValues(DEFAULT_QUESTIONS.map(function (row) { return row.map(asText_); }));
  }
  const typeNames = ['Short answer', 'Paragraph', 'Email', 'Phone', 'Date', 'Time', 'Number', 'Song', 'Yes / No', 'Pick one', 'Pick many', 'Name pairs', 'Note'];
  questions.getRange(2, 3, 500, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(typeNames, true).setAllowInvalid(true).build());
  questions.setColumnWidth(1, 200);
  questions.setColumnWidth(2, 380);
  questions.setColumnWidth(4, 320);
  questions.setColumnWidth(6, 380);
  questions.setColumnWidth(7, 380);

  const settings = sheetWithHeader_(book, SHEETS.settings, ['Setting', 'Value']);
  const existing = readSettings_(book);
  DEFAULT_SETTINGS.forEach(function (pair) {
    if (!Object.prototype.hasOwnProperty.call(existing, pair[0].toLowerCase())) settings.appendRow(pair);
  });
  settings.setColumnWidth(1, 180);
  settings.setColumnWidth(2, 640);

  const pricing = sheetWithHeader_(book, SHEETS.pricing, PRICING_HEADERS);
  if (pricing.getLastRow() < 2) {
    pricing.getRange(2, 1, DEFAULT_PRICING.length, PRICING_HEADERS.length)
      .setNumberFormat('@').setValues(DEFAULT_PRICING.map(function (row) { return row.map(asText_); }));
  }
  pricing.setColumnWidth(1, 260);
  pricing.setColumnWidth(3, 460);

  sheetWithHeader_(book, SHEETS.responses, RESPONSE_HEADERS);
  sheetWithHeader_(book, SHEETS.changes, CHANGE_HEADERS);
  const done = 'The Invites, Questions, Settings, Pricing, Responses, and Changed by tabs are ready.';
  console.log(done);
  try { book.toast(done, 'Wedding form'); } catch (err) {}
}

function newCode_() {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid());
  let code = '';
  for (let i = 0; i < 10; i++) {
    if (i === 5) code += '-';
    code += CODE_ALPHABET.charAt((bytes[i] & 0xff) % CODE_ALPHABET.length);
  }
  return code;
}

// A short ID such as "jt24": the first two letters of the email (or the name) and two digits.
function newId_(seed, used) {
  const letters = (String(seed).toLowerCase().replace(/[^a-z]/g, '') + 'xx').slice(0, 2);
  for (let attempt = 0; ; attempt++) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid());
    // Two digits normally; a third once the two-digit ones for these letters are running out.
    const span = attempt < 50 ? 100 : 1000;
    const number = (((bytes[0] & 0xff) << 8) | (bytes[1] & 0xff)) % span;
    const id = letters + ('00' + number).slice(span === 100 ? -2 : -3);
    if (!used[id]) return id;
  }
}

// Fills in a code, an ID, and a link for every Invites row that has a name or an email.
// Codes and IDs already there are kept. Run it from the spreadsheet's Wedding form menu, or,
// when the script is not attached to the sheet, from the Apps Script editor. To let a second
// person into the same form, add a row for them with the same code.
function createInviteCodes() {
  const book = book_();
  const sheet = book.getSheetByName(SHEETS.invites);
  if (!sheet) { tell_('Run "Set up sheets" (the setup function) first.'); return; }
  const settings = readSettings_(book);
  const link = String(settings['form link'] || '').replace(/[?#].*$/, '');
  if (!link) { tell_('Add the address of the form page as "Form link" in the Settings tab first.'); return; }
  const count = sheet.getLastRow() - 1;
  if (count < 1) { tell_('Type a name in column A of the Invites tab first.'); return; }

  const masterId = String(settings['master id'] || '').trim();
  const rows = sheet.getRange(2, 1, count, INVITE.link + 1).getDisplayValues();
  const usedCodes = {};
  const usedIds = {};
  if (masterId) usedIds[normalizeId_(masterId)] = true;
  rows.forEach(function (row) {
    if (normalizeCode_(row[INVITE.code])) usedCodes[normalizeCode_(row[INVITE.code])] = true;
    if (normalizeId_(row[INVITE.id])) usedIds[normalizeId_(row[INVITE.id])] = true;
  });
  const address = function (code, id) { return link + '?code=' + encodeURIComponent(code) + '&id=' + encodeURIComponent(id); };
  let created = 0;
  const mine = [];
  const output = rows.map(function (row) {
    const name = row[INVITE.name].trim();
    const email = row[INVITE.email].trim();
    let code = row[INVITE.code].trim();
    let id = row[INVITE.id].trim();
    if (!name && !email && !code) { mine.push(['']); return ['', id, '']; }
    if (!code) {
      do { code = newCode_(); } while (usedCodes[normalizeCode_(code)]);
      usedCodes[normalizeCode_(code)] = true;
      created++;
    }
    if (!id) {
      id = newId_(email.split('@')[0] || name, usedIds);
      usedIds[normalizeId_(id)] = true;
    }
    mine.push([masterId ? address(code, masterId) : '']);
    return [code, id, address(code, id)];
  });
  sheet.getRange(2, INVITE.code + 1, count, 2).setNumberFormat('@');
  sheet.getRange(2, INVITE.code + 1, count, 3).setValues(output.map(function (row) { return row.map(asText_); }));
  sheet.getRange(2, INVITE.mine + 1, count, 1).setValues(mine);
  tell_(created ? 'Created ' + created + ' new code' + (created === 1 ? '' : 's') + '. Send each person the link in column E.'
    : 'Every name already has a code. Links in column E were refreshed.');
}
