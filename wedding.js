// Paste the wedding Apps Script web app URL here (it ends in /exec).
// See backend/README.md, step 4. This is a different URL from the song request app's.
const WEDDING_API_URL = 'https://script.google.com/macros/s/AKfycbx7YlRh51I6Na_o1gPj4_8NBpEBJJJ6j0HYHx2A_GUPx1pjoFSBY8bln-F6GZsOSzuV/exec';

// The song request app's Apps Script, used here only for its Spotify search (?q=).
const SONG_SEARCH_URL = 'https://script.google.com/macros/s/AKfycbwSRcXbs1Vf1dWeMqG596A5nSg7mhcksMI0Wtzo7XKBJcNoYUtEJZv14dvJkcRvghQLrA/exec';
const NO_PREFERENCE = 'No preference';

const $ = id => document.getElementById(id);
const views = { loading: $('loadingView'), code: $('codeView'), hub: $('hubView'), section: $('sectionView'), review: $('reviewView') };
const saveBtn = $('saveBtn');
const saveStatus = $('saveStatus');
const leaveDialog = $('leaveDialog');
const removeDialog = $('removeDialog');

let code = '';
let personId = '';       // the short ID of whoever has the form open
let master = false;      // the owner's own view of a form, opened with the master ID
let submission = 'none'; // 'none', 'current' (submitted), or 'stale' (changed since submitting)
let submittedAt = '';
let pricing = null;
let items = [];      // every row of the form in order: questions and notes
let fields = [];     // the rows that take an answer
let sections = [];   // the groups of rows; each opens as its own form
let openSection = null;  // index of the section being edited, or null on the section list
let savedAnswers = {};
let savedJson = '';
let savedAt = '';
let thanksMessage = '';
let saving = false;
let submitting = false;
let leaving = false;
let cameFromReview = false;  // whether the open section was reached from the review page
let onRemove = null;  // what to do when the "remove this?" dialog is confirmed

const normalizeCode = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const normalizeId = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function show(name) {
  for (const [key, view] of Object.entries(views)) view.hidden = key !== name;
  // A section's form and the review page stand on their own, without the welcome text above them.
  $('masthead').hidden = name === 'section' || name === 'review';
}

// While a button's request is in flight it shows a spinner and what it is doing. It is not
// given the disabled attribute, which would drop keyboard focus from it mid-request.
function setBusy(button, label) {
  if (label) {
    button.dataset.label = button.textContent;
    button.textContent = label;
  } else if (button.dataset.label) {
    button.textContent = button.dataset.label;
    delete button.dataset.label;
  }
  button.classList.toggle('is-busy', Boolean(label));
  button.toggleAttribute('aria-disabled', Boolean(label));
  if (label) button.setAttribute('aria-disabled', 'true');
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function setText(id, text) {
  const node = $(id);
  node.textContent = text || '';
  node.hidden = !text;
}

async function api(params, method = 'GET') {
  const post = method === 'POST';
  const response = await fetch(post ? WEDDING_API_URL : `${WEDDING_API_URL}?${new URLSearchParams(params)}`, {
    method,
    // A form-encoded body needs no CORS preflight, which Apps Script cannot answer.
    body: post ? new URLSearchParams(params) : undefined,
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json();
}

// ====== Opening the form ======

function askForCode(message, input = 'codeInput') {
  $('codeMessage').textContent = message || '';
  show('code');
  if (message) $(input).focus();
}

// A form opens with its code plus the ID of the person opening it.
async function openForm(rawCode, rawId) {
  code = normalizeCode(rawCode);
  personId = normalizeId(rawId);
  if (!WEDDING_API_URL) return askForCode('This form is not connected yet. Please check back soon.');
  if (!code && !personId) return askForCode('');
  if (code.length < 4) return askForCode('That code is too short. Check the link or message you were sent.');
  if (!personId) return askForCode('Enter your ID to open the form. It is in the link or message you were sent.', 'idInput');
  show('loading');
  let result;
  try {
    result = await api({ action: 'load', code, id: personId });
  } catch {
    return askForCode('We could not open your form. Check your connection and try again.');
  }
  if (result.status === 'invalid') return askForCode('We could not find that code and ID together. Check the link or message you were sent.');
  if (result.status !== 'success') return askForCode('The form is unavailable right now. Please try again in a few minutes.');
  // Keep the code and ID in the address so a reload or bookmark returns to this form.
  history.replaceState(null, '', `?code=${encodeURIComponent(rawCode.trim())}&id=${encodeURIComponent(rawId.trim())}`);
  render(result);
}

$('codeForm').addEventListener('submit', event => {
  event.preventDefault();
  openForm($('codeInput').value, $('idInput').value);
});

// ====== Building the form ======

const INPUT_TYPES = { text: 'text', email: 'email', phone: 'tel', date: 'date', time: 'time', number: 'number' };
const AUTOCOMPLETE = { email: 'email', phone: 'tel' };

function buildField(question, index) {
  const id = `q${index}`;
  const grouped = ['choice', 'multi', 'pairs'].includes(question.type);
  const wrapper = element(grouped ? 'fieldset' : 'div', 'field');
  const label = element(grouped ? 'legend' : 'label', 'label', question.label);
  // Everything is required unless it says otherwise.
  if (!question.required) label.append(element('span', 'optional-mark', '(optional)'));
  const help = question.help ? element('p', 'help', question.help) : null;
  const error = element('p', 'field-error');
  error.id = `${id}-error`;
  if (help) help.id = `${id}-help`;
  const describedBy = [help && help.id, error.id].filter(Boolean).join(' ');
  wrapper.append(label);
  if (help) wrapper.append(help);

  const field = { question, wrapper, error, input: null, target: null };
  if (question.type === 'song') {
    buildSongPicker(field, id, label, describedBy);
  } else if (question.type === 'pairs') {
    buildPairs(field, id, describedBy);
  } else if (grouped) {
    const multi = question.type === 'multi';
    const choices = element('div', 'choices');
    const inputs = question.options.map(option => {
      const choice = element('label', 'choice');
      const input = document.createElement('input');
      input.type = multi ? 'checkbox' : 'radio';
      input.name = id;
      input.value = option;
      choice.append(input, element('span', '', option));
      choices.append(choice);
      return input;
    });
    wrapper.setAttribute('aria-describedby', describedBy);
    wrapper.append(choices);
    field.read = () => inputs.filter(input => input.checked).map(input => input.value).join(', ');
    field.write = value => {
      const picked = multi ? value.split(',').map(part => part.trim()) : [value];
      inputs.forEach(input => { input.checked = picked.includes(input.value); });
    };
    field.target = inputs[0];
    if (!multi && !question.required) {
      // A radio group cannot be un-picked on its own, and most of these are optional.
      const clear = element('button', 'clear', 'Clear answer');
      clear.type = 'button';
      clear.setAttribute('aria-label', `Clear answer for ${question.label}`);
      clear.addEventListener('click', () => {
        field.write('');
        wrapper.dispatchEvent(new Event('change', { bubbles: true }));
        inputs[0].focus();
      });
      const sync = () => { clear.hidden = !field.read(); };
      wrapper.addEventListener('change', sync);
      field.afterWrite = sync;
      wrapper.append(clear);
      sync();
    }
  } else {
    const input = document.createElement(question.type === 'long' ? 'textarea' : 'input');
    if (question.type === 'long') {
      input.rows = 3;
      input.maxLength = 5000;
    } else {
      input.type = INPUT_TYPES[question.type] || 'text';
      if (input.type === 'number') { input.min = '0'; input.inputMode = 'numeric'; }
      else if (input.type !== 'date' && input.type !== 'time') input.maxLength = 500;
      if (AUTOCOMPLETE[question.type]) input.autocomplete = AUTOCOMPLETE[question.type];
    }
    input.id = id;
    input.name = id;
    label.htmlFor = id;
    input.setAttribute('aria-describedby', describedBy);
    if (question.required) input.setAttribute('aria-required', 'true');
    wrapper.append(input);
    field.input = input;
    field.read = () => input.value.trim();
    field.write = value => { input.value = value; };
    field.target = input;
  }
  wrapper.append(error);
  return field;
}

function ghostButton(text) {
  const button = element('button', 'ghost', text);
  button.type = 'button';
  return button;
}

// Song questions work like the request page: search Spotify and pick a result, or type the
// song in when it is not listed. The answer is stored as "Title — Artist" or "No preference".
function buildSongPicker(field, id, label, describedBy) {
  const { question, wrapper } = field;
  let chosen = '';
  let manual = false;
  let timer;
  let version = 0;
  const changed = () => wrapper.dispatchEvent(new Event('change', { bubbles: true }));

  const searchView = element('div', 'song-search');
  const input = document.createElement('input');
  input.type = 'search';
  input.id = id;
  input.placeholder = 'Type song name or artist';
  input.autocomplete = 'off';
  input.maxLength = 200;
  label.htmlFor = id;
  const status = element('p', 'song-status');
  status.id = `${id}-status`;
  status.setAttribute('role', 'status');
  input.setAttribute('aria-describedby', `${describedBy} ${status.id}`);
  if (question.required) input.setAttribute('aria-required', 'true');
  const results = element('ul', 'song-results');
  results.setAttribute('aria-label', `Search results for ${question.label}`);
  const addOwn = ghostButton('＋ Add a different song');
  addOwn.hidden = true;
  const noPreference = ghostButton(NO_PREFERENCE);
  // Some songs, like the first dance, have to be an actual song.
  noPreference.hidden = !question.noPreference;
  const actions = element('div', 'song-actions');
  actions.append(addOwn, noPreference);
  searchView.append(input, status, results, actions);

  const manualView = element('div', 'song-manual');
  const manualInput = (suffix, text) => {
    const manualLabel = element('label', 'sub-label', text);
    const box = document.createElement('input');
    box.type = 'text';
    box.id = `${id}-${suffix}`;
    box.maxLength = 200;
    box.autocomplete = 'off';
    manualLabel.htmlFor = box.id;
    manualView.append(manualLabel, box);
    return box;
  };
  manualView.append(element('p', 'song-status', 'Enter the song title and artist name.'));
  const titleInput = manualInput('title', 'Song title');
  const artistInput = manualInput('artist', 'Artist name');
  const back = ghostButton('← Back to search');
  const manualActions = element('div', 'song-actions');
  manualActions.append(back);
  manualView.append(manualActions);

  const chosenView = element('div', 'song-chosen');
  const chosenText = element('span', 'song-chosen-text');
  const change = ghostButton('Change');
  change.setAttribute('aria-label', `Change ${question.label}`);
  chosenView.append(chosenText, change);
  wrapper.append(searchView, manualView, chosenView);

  function showState() {
    chosenView.hidden = !chosen;
    manualView.hidden = Boolean(chosen) || !manual;
    searchView.hidden = Boolean(chosen) || manual;
  }
  function resetSearch() {
    clearTimeout(timer);
    ++version;
    input.value = '';
    status.textContent = '';
    results.replaceChildren();
    addOwn.hidden = true;
  }
  function choose(value) {
    chosen = value;
    chosenText.textContent = value;
    manual = false;
    titleInput.value = '';
    artistInput.value = '';
    resetSearch();
    showState();
  }
  function pick(value) {
    choose(value);
    changed();
    change.focus();
  }

  async function search(query, mine) {
    status.textContent = 'Searching…';
    try {
      const response = await fetch(`${SONG_SEARCH_URL}?q=${encodeURIComponent(query)}&limit=5`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Search failed');
      const result = await response.json();
      if (mine !== version) return;
      if (result.status !== 'success') throw new Error('Search failed');
      const listed = new Set();
      const options = [];
      for (const track of result.data) {
        const artists = track.artists.map(artist => artist.name).join(', ');
        const value = `${track.name} — ${artists}`;
        // Spotify often lists the same recording from several albums.
        if (listed.has(value.toLowerCase())) continue;
        listed.add(value.toLowerCase());
        const option = element('button', 'song-option');
        option.type = 'button';
        const title = element('span', 'song-title', track.name);
        if (track.explicit) title.append(element('span', 'explicit-tag', 'Explicit'));
        option.append(title, element('span', 'song-artist', artists));
        option.addEventListener('click', () => pick(value));
        const row = document.createElement('li');
        row.append(option);
        options.push(row);
      }
      results.replaceChildren(...options);
      status.textContent = options.length ? 'Select your song below.' : 'No songs found. Try another search or add it yourself.';
    } catch {
      if (mine !== version) return;
      results.replaceChildren();
      status.textContent = 'Search is unavailable. Try again or add the song yourself.';
    }
    addOwn.hidden = false;
  }
  function startSearch(delay) {
    clearTimeout(timer);
    const mine = ++version;
    const query = input.value.trim();
    results.replaceChildren();
    addOwn.hidden = true;
    status.textContent = query ? 'Waiting to search…' : '';
    if (query) timer = setTimeout(() => search(query, mine), delay);
  }
  input.addEventListener('input', () => startSearch(300));
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    // Enter should search, not submit the whole form.
    event.preventDefault();
    startSearch(0);
  });
  addOwn.addEventListener('click', () => { manual = true; showState(); changed(); titleInput.focus(); });
  back.addEventListener('click', () => { manual = false; showState(); changed(); input.focus(); });
  noPreference.addEventListener('click', () => pick(NO_PREFERENCE));
  change.addEventListener('click', () => { chosen = ''; showState(); changed(); input.focus(); });

  field.read = () => {
    if (chosen) return chosen;
    const title = titleInput.value.trim();
    const artist = artistInput.value.trim();
    return manual && title && artist ? `${title} — ${artist}` : '';
  };
  field.write = value => {
    if (value) return choose(value);
    chosen = '';
    manual = false;
    resetSearch();
    showState();
  };
  // Something typed but not turned into an answer would otherwise be dropped without a word.
  field.problem = () => {
    if (chosen) return '';
    if (manual) {
      const filled = [titleInput, artistInput].filter(box => box.value.trim()).length;
      return filled === 1 ? 'Enter both the song title and the artist name.' : '';
    }
    if (!input.value.trim()) return '';
    return question.noPreference ? 'Select a song from the results, add it yourself, or choose No preference.'
      : 'Select a song from the results or add it yourself.';
  };
  Object.defineProperty(field, 'target', { get: () => chosen ? change : manual ? titleInput : input });
  showState();
}

// A numbered list of paired names, such as "Bridesmaid #1" and "Groomsman #1". It opens with a
// few pairs; more can be added, and the added ones can be removed again. The answer is a list
// of [first, second] names, where either name may be blank.
function buildPairs(field, id, describedBy) {
  const { question, wrapper } = field;
  const [first, second] = question.options;
  const start = question.start || 3;
  const most = Math.max(question.max || 7, start);
  let rows = [];
  let made = 0;

  const list = element('ol', 'pairs');
  const add = ghostButton(`＋ Add another ${first.toLowerCase()} and ${second.toLowerCase()}`);
  const full = element('p', 'pairs-note', `This list holds up to ${most}.`);
  wrapper.setAttribute('aria-describedby', describedBy);
  wrapper.append(list, add, full);

  const names = row => row.inputs.map(input => input.value.trim());
  // Numbers follow position, so removing a pair renumbers the ones after it.
  function number() {
    rows.forEach((row, index) => {
      row.labels.forEach((label, side) => { label.textContent = `${question.options[side]} #${index + 1}`; });
      row.remove.hidden = index < start;
      row.remove.textContent = `Remove #${index + 1}`;
      row.remove.setAttribute('aria-label', `Remove ${first} #${index + 1} and ${second} #${index + 1}`);
    });
    add.hidden = rows.length >= most;
    full.hidden = rows.length < most;
  }
  function addRow(values) {
    const row = { node: element('li', 'pair'), labels: [], inputs: [], remove: element('button', 'clear pair-remove', 'Remove') };
    const key = `${id}-${++made}`;
    for (const side of [0, 1]) {
      const label = element('label', 'sub-label');
      const input = document.createElement('input');
      input.type = 'text';
      input.id = `${key}-${side}`;
      input.maxLength = 100;
      input.autocomplete = 'off';
      input.value = (values && typeof values[side] === 'string') ? values[side] : '';
      label.htmlFor = input.id;
      const box = element('div', 'pair-name');
      box.append(label, input);
      row.node.append(box);
      row.labels.push(label);
      row.inputs.push(input);
    }
    row.remove.type = 'button';
    row.remove.addEventListener('click', () => {
      const typed = names(row).filter(Boolean);
      if (!typed.length) return drop(row);
      // Names have been typed here, so check before throwing them away.
      const position = rows.indexOf(row) + 1;
      $('removeTitle').textContent = `Remove ${first} #${position} and ${second} #${position}?`;
      $('removeText').textContent = `${typed.join(' and ')} will be taken off the list.`;
      onRemove = () => drop(row);
      removeDialog.showModal();
    });
    row.node.append(row.remove);
    list.append(row.node);
    rows.push(row);
    return row;
  }
  function drop(row) {
    const index = rows.indexOf(row);
    if (index === -1) return;
    rows.splice(index, 1);
    row.node.remove();
    number();
    wrapper.dispatchEvent(new Event('change', { bubbles: true }));
    (rows[index] ? rows[index].inputs[0] : add).focus();
  }
  add.addEventListener('click', () => {
    const row = addRow();
    number();
    row.inputs[0].focus();
  });

  field.read = () => {
    const pairs = rows.map(names);
    // Empty pairs at the end do not count, so adding a blank one is not a change to save.
    while (pairs.length && !pairs.at(-1).some(Boolean)) pairs.pop();
    return pairs.length ? pairs : '';
  };
  field.write = value => {
    const pairs = Array.isArray(value) ? value.slice(0, most) : [];
    list.replaceChildren();
    rows = [];
    for (let i = 0; i < Math.max(start, pairs.length); i++) addRow(pairs[i]);
    number();
  };
  Object.defineProperty(field, 'target', { get: () => rows[0].inputs[0] });
  field.write('');
}

$('removeNo').addEventListener('click', () => removeDialog.close());
$('removeYes').addEventListener('click', () => {
  removeDialog.close();
  onRemove?.();
});
removeDialog.addEventListener('close', () => { onRemove = null; });

// For each row, whether it is showing given these answers. Same logic as visibility_ in Code.gs.
function visibility(questions, answers) {
  const indexOf = new Map();
  questions.forEach((question, index) => { if (question.type !== 'note') indexOf.set(question.label, index); });
  const state = [];
  const shown = index => {
    const rules = questions[index].showIf || [];
    if (!rules.length) return true;
    if (state[index] !== undefined) return state[index];
    state[index] = false;
    state[index] = rules.some(rule => {
      const source = indexOf.get(rule.question);
      if (source === undefined || !shown(source)) return false;
      const answer = String(answers[rule.question] || '').toLowerCase();
      const given = questions[source].type === 'multi' ? answer.split(',').map(part => part.trim()) : [answer.trim()];
      return rule.values.some(value => given.includes(value));
    });
    return state[index];
  };
  return questions.map((question, index) => shown(index));
}

// Follow-up questions appear only when the answer they depend on calls for them, and a
// section with nothing to ask drops off the list.
function applyVisibility() {
  const answers = {};
  for (const field of fields) answers[field.question.label] = field.read();
  const shown = visibility(items.map(item => item.question), answers);
  items.forEach((item, index) => { item.node.hidden = !shown[index]; });
  sections.forEach((section, index) => {
    section.empty = !section.items.some(item => !item.node.hidden);
    section.entry.hidden = section.empty;
    section.card.hidden = index !== openSection;
  });
}

function collect() {
  const answers = {};
  for (const field of fields) answers[field.question.label] = field.wrapper.hidden ? '' : field.read();
  return answers;
}

function fill(answers) {
  for (const field of fields) {
    if (!Object.hasOwn(answers, field.question.label)) continue;
    const value = answers[field.question.label] ?? '';
    field.write(field.question.type === 'pairs' ? value : String(value));
    field.afterWrite?.();
  }
}

const isDirty = () => JSON.stringify(collect()) !== savedJson;
const stillNeeded = section => section.fields.filter(field => !field.wrapper.hidden && field.question.required && !field.read());
const asksForSomething = section => section.fields.some(field => !field.wrapper.hidden && field.question.required);
const listedSections = () => sections.filter(section => !section.empty);
const formComplete = () => listedSections().length > 0 && listedSections().every(section => !stillNeeded(section).length);
const timeText = iso => {
  const when = new Date(iso);
  return iso && !Number.isNaN(when.getTime()) ? when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
};
const savedTime = () => timeText(savedAt);
const submittedText = () => timeText(submittedAt) ? `Submitted ${timeText(submittedAt)}.` : 'Submitted.';

// The price list from the sheet's Pricing tab, or nothing when that tab is empty.
function pricingPanel() {
  if (!pricing || !Array.isArray(pricing.items) || !pricing.items.length) return [];
  const panel = element('section', 'panel pricing');
  panel.append(element('h2', '', pricing.title || 'Pricing'));
  if (pricing.note) panel.append(element('p', 'pricing-note', pricing.note));
  const list = element('ul', 'price-list');
  for (const item of pricing.items) {
    const row = document.createElement('li');
    const text = element('span', 'price-text');
    text.append(element('span', 'price-name', item.service));
    if (item.details) text.append(element('span', 'price-details', item.details));
    row.append(text, element('span', 'price-amount', item.price));
    list.append(row);
  }
  panel.append(list);
  return [panel];
}

const CHECK_ICON = '<svg class="check" viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><circle cx="12" cy="12" r="11"/><path d="M7 12.4l3.3 3.3L17 9"/></svg>';

function render(result) {
  const settings = result.settings || {};
  if (settings.title) {
    $('pageTitle').textContent = settings.title;
    document.title = settings.title;
  }
  setText('business', settings.business);
  setText('prepared', result.name ? `Prepared for ${result.name}` : '');
  setText('tagline', settings.tagline);
  const welcome = $('welcome');
  welcome.replaceChildren(...String(settings.welcome || '').split(/\n+/).filter(line => line.trim())
    .map(line => element('p', '', line.trim())));
  welcome.hidden = !welcome.children.length;
  thanksMessage = settings.thanks || 'Thank you! Your form has been submitted.';
  master = Boolean(result.master);
  submission = result.submission || 'none';
  submittedAt = result.submittedAt || '';
  pricing = result.pricing || null;
  setText('masterNote', master ? `Master view · ${result.who || personId}` : '');
  $('hubPricing').replaceChildren(...pricingPanel());

  items = [];
  fields = [];
  sections = [];
  openSection = null;
  $('sections').replaceChildren();
  $('sectionList').replaceChildren();
  let section = null;
  (result.questions || []).forEach((question, index) => {
    if (!section || question.section !== section.name) {
      section = addSection(question.section);
    }
    const item = { question, node: null };
    if (question.type === 'note') {
      item.node = element('p', 'note', question.label);
    } else {
      const field = buildField(question, index);
      item.node = field.wrapper;
      fields.push(field);
      section.fields.push(field);
    }
    items.push(item);
    section.items.push(item);
    section.card.append(item.node);
  });

  fill(result.answers || {});
  applyVisibility();
  savedAnswers = collect();
  savedJson = JSON.stringify(savedAnswers);
  savedAt = result.savedAt || '';
  updateHub();
  show('hub');
}

function addSection(name) {
  const index = sections.length;
  const card = element('section', 'section');
  const eyebrow = element('p', 'eyebrow');
  const heading = element('h2', '', name || 'More questions');
  heading.tabIndex = -1;
  card.append(eyebrow, heading);
  $('sections').append(card);

  const entry = document.createElement('li');
  const link = element('button', 'section-link');
  link.type = 'button';
  link.insertAdjacentHTML('afterbegin', CHECK_ICON);
  const text = element('span', 'section-link-text');
  const progress = element('span', 'section-progress');
  text.append(element('span', 'section-name', heading.textContent), progress);
  const chevron = element('span', 'chevron', '›');
  chevron.setAttribute('aria-hidden', 'true');
  link.append(text, chevron);
  link.addEventListener('click', () => goToSection(index));
  entry.append(link);
  $('sectionList').append(entry);

  const section = { name, card, eyebrow, heading, entry, link, progress, items: [], fields: [], empty: false };
  sections.push(section);
  return section;
}

// ====== Section list ======

function updateHub() {
  let finished = 0;
  let total = 0;
  for (const section of listedSections()) {
    const needed = stillNeeded(section).length;
    // A section that asks for nothing required, like additional comments, is never checked off.
    const counts = asksForSomething(section);
    if (counts) total++;
    if (counts && !needed) finished++;
    section.entry.classList.toggle('is-complete', counts && !needed);
    section.entry.classList.toggle('is-optional', !counts);
    const filled = section.fields.some(field => !field.wrapper.hidden && field.read());
    section.progress.textContent = needed ? `${needed} still needed` : counts ? 'Complete' : filled ? 'Filled in' : 'Optional';
  }
  const complete = formComplete();
  const submitted = complete && submission === 'current';
  const summary = $('hubSummary');
  summary.textContent = submitted ? thanksMessage : complete ? 'Every section is complete.' : `${finished} of ${total} sections complete`;
  summary.classList.toggle('is-complete', submitted);
  // The bar under the count; it gives way to the thank-you message once the form is submitted.
  const bar = $('hubProgress');
  bar.hidden = submitted || total === 0;
  bar.setAttribute('aria-valuemax', total);
  bar.setAttribute('aria-valuenow', finished);
  bar.firstElementChild.style.width = total ? `${Math.round(finished / total * 100)}%` : '0';
  $('hubSaved').textContent = savedTime() ? `Last saved ${savedTime()}` : '';

  // Reviewing and submitting open up once everything needed is in. The master view can always review.
  const review = $('reviewBtn');
  $('submitPanel').hidden = !complete && !master;
  $('submitNote').textContent = submitted ? submittedText()
    : complete && submission === 'stale' ? 'Answers have changed since this form was submitted. Review them and submit again.'
    : complete ? 'Everything needed is filled in. Review your answers, then submit the form.'
    : 'Not everything is filled in yet. You can still look over the answers so far.';
  review.textContent = complete && !submitted ? 'Review and submit' : 'Review answers';
  review.className = complete && !submitted ? 'button' : 'ghost';
}

// What happens to a section's unsaved typing when it is left: the saved answers go back in,
// which also clears any half-finished song search.
function leaveSection() {
  const from = openSection;
  openSection = null;
  if (removeDialog.open) removeDialog.close();
  fill(savedAnswers);
  applyVisibility();
  for (const field of fields) setMark(field, '');
  return from;
}

function showSection(index) {
  openSection = index;
  applyVisibility();
  const section = sections[index];
  const listed = listedSections();
  section.eyebrow.textContent = `Section ${listed.indexOf(section) + 1} of ${listed.length}`;
  // Returning to a half-finished section: point out what is left.
  const needed = stillNeeded(section);
  const required = section.fields.filter(field => !field.wrapper.hidden && field.question.required);
  for (const field of section.fields) setMark(field, needed.length < required.length && needed.includes(field) ? 'Still needed.' : '', 'needed');
  showSavedStatus();
  updateBar();
  show('section');
  window.scrollTo(0, 0);
  section.heading.focus({ preventScroll: true });
}

function showHub() {
  const from = leaveSection();
  updateHub();
  show('hub');
  if (from !== null && sections[from] && !sections[from].empty) {
    sections[from].entry.scrollIntoView({ block: 'center' });
    sections[from].link.focus({ preventScroll: true });
  } else {
    window.scrollTo(0, 0);
  }
}

// ====== Review and submit ======

// An answer as a person would read it, rather than as it is stored.
function answerText(field) {
  const value = field.read();
  const { type, options } = field.question;
  if (!value) return '';
  if (type === 'pairs') {
    return value.map((pair, index) => pair.map((name, side) => name && `${options[side]} #${index + 1}: ${name}`).filter(Boolean).join(' · '))
      .filter(Boolean).join('\n');
  }
  if (type === 'time' && /^\d{1,2}:\d{2}$/.test(value)) {
    const [hour, minute] = value.split(':').map(Number);
    return new Date(2000, 0, 1, hour, minute).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  if (type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day).toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }
  return value;
}

function goToSection(index, fromReview = false) {
  // A history entry per section makes the phone's own Back button return to where it was opened from.
  history.pushState({ section: index, fromReview }, '', `${location.search}#section-${index + 1}`);
  cameFromReview = fromReview;
  showSection(index);
}

function renderReview() {
  const body = $('reviewBody');
  body.replaceChildren();
  sections.forEach((section, index) => {
    if (section.empty) return;
    const card = element('section', 'section review-section');
    const head = element('div', 'review-head');
    const edit = ghostButton('Edit');
    edit.setAttribute('aria-label', `Edit ${section.heading.textContent}`);
    edit.addEventListener('click', () => goToSection(index, true));
    head.append(element('h3', '', section.heading.textContent), edit);
    const list = element('dl', 'review-list');
    for (const field of section.fields) {
      if (field.wrapper.hidden) continue;
      const text = answerText(field);
      const answer = element('dd', text ? '' : 'review-empty', text || (field.question.required ? 'Still needed' : 'No answer'));
      if (!text && field.question.required) answer.classList.add('review-needed');
      list.append(element('dt', '', field.question.label), answer);
    }
    card.append(head, list);
    body.append(card);
  });
  $('reviewPricing').replaceChildren(...pricingPanel());
  updateReview();
}

function updateReview() {
  const needed = listedSections().reduce((count, section) => count + stillNeeded(section).length, 0);
  const submitted = !needed && submission === 'current';
  const done = $('reviewDone');
  done.textContent = submitted ? thanksMessage : '';
  done.hidden = !submitted;
  $('reviewNote').textContent = needed ? 'These are the answers so far. Use Edit to change a section.'
    : submitted ? 'These are the answers you submitted. Use Edit to change a section, then submit again.'
    : 'Check that everything is right. Use Edit to change a section, then press Submit Form.';
  $('submitBtn').hidden = Boolean(needed) || submitted;
  const status = $('submitStatus');
  status.className = `save-status${submitted ? ' is-saved' : ''}`;
  status.textContent = needed ? `${needed} ${needed === 1 ? 'answer is' : 'answers are'} still needed before this can be submitted.`
    : submitted ? submittedText()
    : submission === 'stale' ? 'Answers have changed since this form was submitted.' : 'Ready to submit.';
}

function showReview() {
  leaveSection();
  renderReview();
  show('review');
  window.scrollTo(0, 0);
  $('reviewHeading').focus({ preventScroll: true });
}

$('reviewBtn').addEventListener('click', () => {
  history.pushState({ review: true }, '', `${location.search}#review`);
  showReview();
});
$('reviewBackBtn').addEventListener('click', () => { if (!submitting) history.back(); });

$('submitBtn').addEventListener('click', async () => {
  if (submitting) return;
  const button = $('submitBtn');
  const status = $('submitStatus');
  const fail = text => { status.textContent = text; status.className = 'save-status is-error'; };
  submitting = true;
  setBusy(button, 'Submitting…');
  status.className = 'save-status';
  status.textContent = 'Submitting…';
  try {
    let result;
    try {
      result = await api({ action: 'submit', code, id: personId }, 'POST');
    } catch (error) {
      // The submission can land even when its reply cannot be read, so ask the sheet before reporting a failure.
      const check = await api({ action: 'load', code, id: personId });
      if (check.status !== 'success' || check.submission !== 'current') throw error;
      result = { status: 'success', submittedAt: check.submittedAt };
    }
    if (result.status === 'success') {
      submission = 'current';
      submittedAt = result.submittedAt || '';
      updateReview();
      window.scrollTo(0, 0);
      $('reviewDone').focus({ preventScroll: true });
    } else if (result.status === 'incomplete') {
      fail('Some answers are still needed. Go back and finish those sections first.');
    } else if (result.status === 'invalid') {
      fail('This code is no longer active. Please contact us.');
    } else {
      throw new Error(result.message || 'Submit failed');
    }
  } catch {
    fail('We could not submit the form. Check your connection and try again. Your answers are still saved.');
  } finally {
    submitting = false;
    setBusy(button, '');
  }
});

// Something in the open section still has to be saved or sorted out: a changed answer, or
// typing that has not been turned into an answer yet, such as a half-finished song search.
function hasWork() {
  if (openSection === null) return false;
  return isDirty() || sections[openSection].fields.some(field => !field.wrapper.hidden && field.problem && Boolean(field.problem()));
}

// With nothing to save, the main button is the way back. With something to save it saves,
// and a separate Back button offers to leave without saving.
function updateBar() {
  if (saving) return;
  const work = hasWork();
  saveBtn.type = work ? 'submit' : 'button';
  saveBtn.textContent = work ? 'Save my answers' : cameFromReview ? '← Back to review' : '← Back to sections';
  $('backBtn').hidden = !work;
}

saveBtn.addEventListener('click', () => {
  // With something to save, the click submits the form and the save handler takes over.
  if (saving || hasWork()) return;
  history.back();
});
$('backBtn').addEventListener('click', () => {
  if (saving) return;
  if (isDirty()) return leaveDialog.showModal();
  history.back();
});
$('stayBtn').addEventListener('click', () => leaveDialog.close());
$('leaveBtn').addEventListener('click', () => {
  leaveDialog.close();
  leaving = true;
  history.back();
});

window.addEventListener('popstate', event => {
  if (!sections.length) return;
  if (openSection !== null && isDirty() && !leaving) {
    // The browser's own Back button was used with unsaved changes: stay until the person decides.
    history.pushState({ section: openSection, fromReview: cameFromReview }, '', `${location.search}#section-${openSection + 1}`);
    if (!leaveDialog.open) leaveDialog.showModal();
    return;
  }
  leaving = false;
  const state = event.state || {};
  const target = Number.isInteger(state.section) ? state.section : null;
  cameFromReview = Boolean(state.fromReview);
  if (target !== null && sections[target] && !sections[target].empty) showSection(target);
  else if (state.review && (master || formComplete())) showReview();
  else showHub();
});

// Closing or reloading the tab with unsaved changes asks first, the same as Back does.
window.addEventListener('beforeunload', event => {
  if (openSection === null || !isDirty()) return;
  event.preventDefault();
  event.returnValue = '';
});

// ====== Saving ======

function setStatus(text, kind) {
  saveStatus.textContent = text;
  saveStatus.className = `save-status${kind ? ` is-${kind}` : ''}`;
}

function showSavedStatus() {
  setStatus(savedTime() ? `Last saved ${savedTime()}` : 'Nothing saved yet.');
}

// A message under a question: "error" stops a save, "needed" only points out a gap.
function setMark(field, message, kind = 'error') {
  field.error.textContent = message;
  field.wrapper.classList.toggle('has-error', Boolean(message) && kind === 'error');
  field.wrapper.classList.toggle('needs-answer', Boolean(message) && kind === 'needed');
  if (field.input) field.input.toggleAttribute('aria-invalid', Boolean(message) && kind === 'error');
}

// Unanswered questions do not stop a save; answers that cannot be stored as typed do.
function checkAnswers(section) {
  let first = null;
  for (const field of section.fields) {
    let message = '';
    if (field.wrapper.hidden) {
      // Not being asked, so nothing to check.
    } else if (field.problem) {
      message = field.problem();
    } else if (field.input && !field.input.validity.valid) {
      message = field.question.type === 'email' ? 'Enter a full email address, like name@example.com.' : 'Check this answer.';
    }
    setMark(field, message);
    if (message && !first) first = field;
  }
  if (first) reveal(first);
  return !first;
}

// Centre the field so its message is not hidden behind the save bar.
function reveal(field) {
  field.wrapper.scrollIntoView({ block: 'center' });
  field.target.focus({ preventScroll: true });
}

function onEdit(event) {
  if (openSection === null) return;
  const field = fields.find(item => item.wrapper.contains(event.target));
  if (field && field.error.textContent) setMark(field, '');
  applyVisibility();
  if (isDirty()) setStatus('You have unsaved changes.');
  else showSavedStatus();
  updateBar();
}
views.section.addEventListener('input', onEdit);
views.section.addEventListener('change', onEdit);

async function sendAnswers(answers) {
  const saveId = Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');
  try {
    return await api({ action: 'save', code, id: personId, answers: JSON.stringify(answers), saveId }, 'POST');
  } catch (error) {
    // The save can land even when its reply cannot be read, so ask the sheet before reporting a failure.
    const check = await api({ action: 'load', code, id: personId });
    if (check.status === 'success' && check.saveId === saveId) {
      return { status: 'success', savedAt: check.savedAt, submission: check.submission };
    }
    throw error;
  }
}

views.section.addEventListener('submit', async event => {
  event.preventDefault();
  // Pressing Enter in a text box with nothing to save does nothing.
  if (saving || openSection === null || !hasWork()) return;
  const section = sections[openSection];
  if (!checkAnswers(section)) return setStatus('Some answers need a look before saving.', 'error');
  saving = true;
  setBusy(saveBtn, 'Saving…');
  setStatus('Saving…');
  // Only the answers that differ from what is saved are sent, so nobody else's changes to
  // the rest of the form are overwritten and the sheet can record who changed each answer last.
  const answers = collect();
  const changes = {};
  for (const [label, value] of Object.entries(answers)) {
    if (JSON.stringify(value) !== JSON.stringify(savedAnswers[label] ?? '')) changes[label] = value;
  }
  try {
    const result = await sendAnswers(changes);
    if (result.status === 'success') {
      savedAnswers = answers;
      savedJson = JSON.stringify(answers);
      savedAt = result.savedAt || savedAt;
      submission = result.submission || submission;
      // Anything typed while the save was in flight is still unsaved.
      if (isDirty()) return setStatus('You have unsaved changes.');
      const needed = stillNeeded(section);
      for (const field of needed) setMark(field, 'Still needed.', 'needed');
      setStatus(needed.length
        ? `Saved. ${needed.length} ${needed.length === 1 ? 'answer is' : 'answers are'} still needed in this section.`
        : 'Saved. This section is complete.', 'saved');
    } else if (result.status === 'invalid') {
      setStatus('This code is no longer active. Please contact us.', 'error');
    } else {
      throw new Error(result.message || 'Save failed');
    }
  } catch {
    setStatus('We could not save your answers. Check your connection and try again. Nothing you typed is lost.', 'error');
  } finally {
    saving = false;
    setBusy(saveBtn, '');
    updateBar();
  }
});

const link = new URLSearchParams(location.search);
$('codeInput').value = link.get('code') || '';
$('idInput').value = link.get('id') || '';
openForm($('codeInput').value, $('idInput').value);
