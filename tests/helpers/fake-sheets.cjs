// A small in-memory stand-in for the Apps Script services used by backend/Code.gs.
// Writes are parsed the way Sheets parses typed input, so the tests catch values that
// would turn into formulas, dates, or numbers in the real spreadsheet.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

class Formula { constructor(text) { this.text = text; } }

// The one spreadsheet that exists in this stand-in.
const SHEET_ID = '1AbC_dEf-GhIjKlMnOpQrStUvWxYz0123456789abcde';

function parseEntry(value, format) {
  if (typeof value !== 'string') return value;
  if (value.startsWith("'")) return value.slice(1);
  if (/^[=+]/.test(value)) return new Formula(value);
  if (format === '@') return value;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(value + 'T00:00:00');
  return value;
}

function display(value) {
  if (value instanceof Formula) return '#FORMULA';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return `${value.getMonth() + 1}/${value.getDate()}/${value.getFullYear()}`;
  }
  return value == null ? '' : String(value);
}

class FakeRange {
  constructor(sheet, row, column, rows, columns) {
    if (!(row >= 1 && column >= 1)) throw new Error('Range must start at row and column 1 or later');
    if (!(rows >= 1 && columns >= 1)) throw new Error('The number of rows and columns in the range must be at least 1');
    if (row + rows - 1 > sheet.maxRows || column + columns - 1 > sheet.maxColumns) {
      throw new Error('The coordinates of the range are outside the dimensions of the sheet');
    }
    Object.assign(this, { sheet, row, column, rows, columns });
  }
  read(convert) {
    return Array.from({ length: this.rows }, (_, r) => Array.from({ length: this.columns }, (_, c) => {
      const value = this.sheet.cells.get(`${this.row + r},${this.column + c}`);
      return convert(value === undefined ? '' : value);
    }));
  }
  getValues() { return this.read(value => value); }
  getDisplayValues() { return this.read(display); }
  getValue() { return this.getValues()[0][0]; }
  setValues(values) {
    if (values.length !== this.rows || values.some(row => row.length !== this.columns)) {
      throw new Error('The data does not match the dimensions of the range');
    }
    values.forEach((row, r) => row.forEach((value, c) => {
      const key = `${this.row + r},${this.column + c}`;
      const parsed = parseEntry(value, this.sheet.formats.get(key));
      if (parsed === '' || parsed == null) this.sheet.cells.delete(key);
      else this.sheet.cells.set(key, parsed);
    }));
    return this;
  }
  setValue(value) { return this.setValues(this.read(() => value)); }
  setNumberFormat(format) {
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.columns; c++) this.sheet.formats.set(`${this.row + r},${this.column + c}`, format);
    }
    return this;
  }
  setFontWeight() { return this; }
  setDataValidation() { return this; }
}

class FakeSheet {
  constructor(name) {
    Object.assign(this, { name, cells: new Map(), formats: new Map(), maxRows: 1000, maxColumns: 26 });
  }
  extent(index) {
    let last = 0;
    for (const key of this.cells.keys()) last = Math.max(last, Number(key.split(',')[index]));
    return last;
  }
  getLastRow() { return this.extent(0); }
  getLastColumn() { return this.extent(1); }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxColumns; }
  insertRowsAfter(after, count) { this.maxRows += count; }
  insertColumnsAfter(after, count) { this.maxColumns += count; }
  getRange(row, column, rows = 1, columns = 1) { return new FakeRange(this, row, column, rows, columns); }
  getDataRange() { return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  appendRow(values) {
    const row = this.getLastRow() + 1;
    if (row > this.maxRows) this.maxRows = row;
    this.getRange(row, 1, 1, values.length).setValues([values]);
  }
  setFrozenRows() {}
  setColumnWidth() {}
  // Test conveniences
  table() { return this.getDataRange().getDisplayValues(); }
  raw() { return this.getDataRange().getValues(); }
}

// attached: false stands in for a script made at script.google.com rather than from the
// sheet's Extensions menu; it then finds the sheet through its SPREADSHEET_ID property.
function createBackend({ attached = true, properties = {} } = {}) {
  const sheets = new Map();
  const cache = new Map();
  const alerts = [];
  const logs = [];
  let locked = false;
  const book = {
    getSheetByName: name => sheets.get(name) || null,
    insertSheet: name => { const sheet = new FakeSheet(name); sheets.set(name, sheet); return sheet; },
    getSpreadsheetTimeZone: () => 'America/New_York',
    toast() { if (!attached) throw new Error('Cannot call toast from this context.'); }
  };
  const lock = { waitLock() { locked = true; }, hasLock: () => locked, releaseLock() { locked = false; } };
  const validation = { requireValueInList() { return validation; }, setAllowInvalid() { return validation; }, build: () => ({}) };
  const menu = { addItem() { return menu; }, addToUi() {} };
  const context = vm.createContext({
    console: { error() {}, log: message => logs.push(message) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => (attached ? book : null), flush() {},
      openById: id => {
        if (id !== SHEET_ID) throw new Error('Unexpected error while getting the method or property openById on object SpreadsheetApp.');
        return book;
      },
      getUi: () => {
        if (!attached) throw new Error('Cannot call SpreadsheetApp.getUi() from this context.');
        return { createMenu: () => menu, alert: message => alerts.push(message) };
      },
      newDataValidation: () => validation
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => (key in properties ? properties[key] : null) }) },
    LockService: { getScriptLock: () => lock },
    CacheService: { getScriptCache: () => ({ get: key => cache.get(key) || null, put: (key, value) => cache.set(key, value) }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text), text }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      getUuid: () => crypto.randomUUID(),
      // Only the one pattern Code.gs uses: 'MMM d, yyyy h:mm a'.
      formatDate: (date, timeZone) => new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date).replace(/(\d{4}),/, '$1'),
      // Apps Script returns signed bytes.
      computeDigest: (algorithm, text) => Array.from(new Int8Array(crypto.createHash(algorithm).update(text).digest()))
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../backend/Code.gs'), 'utf8'), context);
  return {
    context, alerts, logs, properties, Formula,
    sheet: name => sheets.get(name),
    locked: () => locked,
    load: (code, id) => context.doGet({ parameter: { action: 'load', code, id } }),
    // Like the page, this sends only the answers given; anything left out stays as saved.
    save: (code, id, answers, extra = {}) => context.doPost({
      parameter: { action: 'save', code, id, answers: typeof answers === 'string' ? answers : JSON.stringify(answers), ...extra }
    }),
    submit: (code, id) => context.doPost({ parameter: { action: 'submit', code, id } })
  };
}

module.exports = { createBackend, SHEET_ID };
