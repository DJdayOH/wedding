// Local preview of the wedding form with no Google account needed: npm run preview
// Runs backend/Code.gs against an in-memory spreadsheet. Answers are lost when it stops.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createBackend } = require('../tests/helpers/fake-sheets.cjs');

const PORT = Number(process.env.PORT) || 8123;
const ROOT = path.join(__dirname, '..');
const ORIGIN = `http://localhost:${PORT}`;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

const backend = createBackend();
backend.context.setup();
const invites = backend.sheet('Invites');
// Two people share Ana & Ben's form; Cara & Dev have their own.
invites.getRange(2, 1, 3, 4).setValues([
  ['Ana & Ben', 'ana@example.com', 'DEMO-ANA-BEN', 'an24'],
  ['Ben', 'ben@example.com', 'DEMO-ANA-BEN', 'be31'],
  ['Cara & Dev', 'cara@example.com', 'DEMO-CARA-DEV', 'ca17']
]);
const settings = backend.sheet('Settings');
const settingRow = name => settings.table().findIndex(row => row[0] === name) + 1;
settings.getRange(settingRow('Form link'), 2).setValue(`${ORIGIN}/`);
settings.getRange(settingRow('Contact info'), 2).setValue('Cell: 555-0100 · dj@example.com (sample contact line)');
backend.context.createInviteCodes();

const escapeHtml = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function sheetPage() {
  const tabs = ['Invites', 'Responses', 'Changed by', 'Pricing', 'Questions', 'Settings'].map(name => {
    const rows = backend.sheet(name).table();
    const cells = (row, tag) => row.map(cell => `<${tag}>${escapeHtml(cell)}</${tag}>`).join('');
    return `<h2>${name}</h2><div class="scroll"><table><tr>${cells(rows[0], 'th')}</tr>${rows.slice(1).map(row => `<tr>${cells(row, 'td')}</tr>`).join('')}</table></div>`;
  }).join('');
  return `<!doctype html><meta charset="utf-8"><title>Preview spreadsheet</title><style>
    body{font:14px system-ui,sans-serif;margin:24px;color:#222}h2{margin:28px 0 8px}.scroll{overflow-x:auto}
    table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:6px 10px;text-align:left;vertical-align:top;white-space:pre-wrap;max-width:320px}
    th{background:#f1f1f1;white-space:nowrap}</style>
    <h1>Preview spreadsheet</h1><p>This is what your Google Sheet would hold. Reload after saving the form.</p>${tabs}`;
}

http.createServer((req, res) => {
  const url = new URL(req.url, ORIGIN);
  const send = (status, type, body) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  if (url.pathname === '/api') {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const result = req.method === 'POST'
        ? backend.context.doPost({ parameter: Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString())) })
        : backend.context.doGet({ parameter: Object.fromEntries(url.searchParams) });
      send(200, 'application/json', JSON.stringify(result));
    });
    return;
  }
  if (url.pathname === '/sheet') return send(200, TYPES['.html'], sheetPage());
  let file = decodeURIComponent(url.pathname);
  if (file.endsWith('/')) file += 'index.html';
  const full = path.join(ROOT, file);
  if (!['/index.html', '/wedding.css', '/wedding.js'].includes(file) || !fs.existsSync(full)) return send(404, 'text/plain', 'Not found');
  let body = fs.readFileSync(full);
  // Point the page at this preview backend without touching the real file.
  if (file === '/wedding.js') body = body.toString().replace(/const WEDDING_API_URL = '[^']*';/, "const WEDDING_API_URL = '/api';");
  send(200, TYPES[path.extname(full)] || 'application/octet-stream', body);
}).listen(PORT, () => {
  console.log(`Wedding form preview running. Stop it with Ctrl+C.\n`);
  for (const row of invites.table().slice(1)) console.log(`  ${row[0].padEnd(12)} ${row[4]}`);
  console.log(`  ${'You (master)'.padEnd(12)} ${invites.table()[1][8]}`);
  console.log(`\n  Spreadsheet   ${ORIGIN}/sheet\n  No code       ${ORIGIN}/`);
});
