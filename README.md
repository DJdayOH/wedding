# Sonic Wave wedding form

A wedding reception form published with GitHub Pages at https://djdayoh.github.io/wedding/.

Each form has a private code and each person invited to it a short ID, both carried in the link they are sent. They fill the form in a section at a time, review their answers, and submit. Answers, who last changed each one, and the price list live in a private Google Sheet, reached through an Apps Script web app.

- `index.html`, `wedding.css`, `wedding.js`: the page. There is no build step beyond `npm run build`, which refreshes the version tags in `index.html`; run it after editing the CSS or JavaScript.
- `backend/Code.gs`: the Apps Script that goes with the spreadsheet. Setup and day-to-day use are in [backend/README.md](backend/README.md).
- `npm test`: tests the script against an in-memory stand-in for Google Sheets.
- `npm run preview`: runs the whole form locally at http://localhost:8123 with sample invites and no Google account.

Song questions use the Spotify search of the [song request app](https://github.com/DJdayOH/youth-requests).
