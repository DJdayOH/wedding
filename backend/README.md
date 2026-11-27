# Wedding form setup

The wedding form is the page at the top of this repository, published with GitHub Pages at `https://djdayoh.github.io/wedding/`. It keeps its answers in its own private Google Sheet through its own Apps Script. The only thing it shares with the song request app is that app's Spotify song search.

Each form has a private code, and each person invited to it has a short ID such as `jt24`. Their link opens a list of sections. Each section opens as its own short form with its own Save button, so they can fill in what they know and come back for the rest. A section shows a green check once every required question in it is answered. When every section is finished, they review all their answers and press **Submit Form**. The page also shows your price list.

Answers save to one row of your spreadsheet, and a second tab records who last changed each answer. Your own ID (`DJAY` unless you change it) opens every form.

## One-time setup (about 10 minutes)

1. **Create the spreadsheet.** In Google Drive, make a new Google Sheet and name it (for example, "Wedding forms"). Keep it private; do not share or publish it.
2. **Add the script.** In that sheet, open Extensions → Apps Script. Delete the sample code, paste in all of `Code.gs`, and save.
3. **Create the tabs.** In the Apps Script editor, choose `setup` in the function dropdown and press Run. Approve the permission prompt (it asks for access to this spreadsheet). The sheet now has six tabs: Invites, Questions, Settings, Pricing, Responses, Changed by. Reload the sheet to see the new **Wedding form** menu.
4. **Deploy the web app.** In the Apps Script editor: Deploy → New deployment → type **Web app**. Set *Execute as* to **Me** and *Who has access* to **Anyone**. Deploy, then copy the web app URL (it ends in `/exec`).
5. **Connect the page.** Paste that URL between the quotes on the `WEDDING_API_URL` line at the top of `wedding.js`. Run `npm run build`, then commit and push so GitHub Pages publishes it.
6. **Check the Settings tab.** Fill in *Contact info* (phone and email); it is shown at the bottom of the form and is kept in the sheet rather than in this public repository. Look over *Master ID*, *Pricing title*, and *Pricing note*.
7. **Check the Pricing tab.** It starts with the current price list. Edit it there whenever prices change.

### If the script was not created from inside the spreadsheet

A script made at script.google.com, instead of through the sheet's Extensions → Apps Script menu, is not attached to any spreadsheet, and `setup` stops with a message saying so. (Extensions → Apps Script sometimes refuses to open, with "Sorry, unable to open the file at this time", when the browser is signed in to more than one Google account; a private window signed in to only the sheet's account avoids that.) To use such a script as it is:

1. In the Apps Script editor, open **Project Settings** (the gear), scroll to **Script Properties**, and add a property named `SPREADSHEET_ID` whose value is your spreadsheet's link. Save.
2. Run `setup` and approve the permission prompt. Because the script is not attached to one sheet, Google asks for access to your spreadsheets in general.
3. Deploy as in step 4 above.

Everything works the same, with one difference: the **Wedding form** menu does not appear in the spreadsheet. Run `createInviteCodes` from the Apps Script editor instead (choose it in the function dropdown and press Run); its message appears in the execution log.

## Sending the form to someone

1. In the Invites tab, type their name in column A (for example, "Ana & Ben") and their email in column B. Add as many rows as you like.
2. Choose **Wedding form → Create codes and IDs**. The code, ID, and link columns fill in.
3. Send each person the link from column E. It carries both their code and their ID.

| Column | What it holds |
| --- | --- |
| A Name | Who the form is for. Shown as "Prepared for …". |
| B Email | Whose ID this is. Nothing is emailed; it is for your reference and for making the ID. |
| C Code | The form's code. Rows with the same code share one form. |
| D ID | That person's short ID: the first two letters of their email (or name) and two digits. |
| E Link | The link to send them. |
| F Opened | When they first opened the form. |
| G Last saved | When they last saved a change. |
| H Status | `5 answers still needed`, `Complete, not submitted`, `Submitted`, or `Changed since submitting`. |
| I My link | Your own link to that form, using the master ID. |

**Two people on one form.** Add a second row with the other person's name and email, copy the form's code into column C, and run the menu item again. They get their own ID and link, and both see and edit the same answers.

**Your own view.** The link in column I opens that form with the master ID. It works like anyone else's view, except that it says "Master view" at the top and lets you review the answers at any point, before the form is finished. You can edit a form and submit it on the couple's behalf; your changes are recorded under the master ID. Who changed each answer is not shown on the page: look in the Changed by tab.

To use a code or ID of your own, type it in column C or D before running the menu item (codes need at least 4 letters or numbers; a short or guessable code is easier for a stranger to guess). To cut someone off, delete their ID from the Invites tab; to close a form entirely, delete its code from every row. Saved answers stay in Responses.

## Reading the answers

- **Responses** has one row per form: the code, the name, when it was first and last saved, when it was submitted and by whom, then one column per question.
- **Changed by** has the same rows and question columns. Each cell says who last changed that answer and when, like `jt24 · Nov 26, 2026 3:47 PM`. Only answers that actually changed are updated, so saving a section without touching an answer leaves its name alone.
- Because people save one section at a time, a row can be partly filled in. Check the Status column before treating a form as final. A change made after submitting sets it to `Changed since submitting` until the form is submitted again.

## Changing the questions

Edit the Questions tab. Changes show up the next time someone opens their link; there is nothing to redeploy.

| Column | What it does |
| --- | --- |
| Section | The section the question belongs to; each section is one entry on the person's list and opens as its own form. Leave blank to stay in the section above. |
| Question | The text people see. It is also the column heading in Responses, so each question needs different text. |
| Type | Short answer, Paragraph, Email, Phone, Date, Time, Number, Song, Yes / No, Pick one, Pick many, Name pairs, or Note (text only, no answer). |
| Options | For Pick one and Pick many: the choices, separated by commas. For Name pairs: the two names for each side of a pair (`Bridesmaid, Groomsman`). For Song: `No preference` to offer a "No preference" button. |
| Optional | Every question is required unless you type `Yes` here. Optional questions show "(optional)" after the question. |
| Show only if | Leave blank to always ask. To make a follow-up question, write the question it depends on, `=`, and the answer that triggers it: `Cutting of the cake = Yes`. |
| Help text | Optional smaller text under the question. |

**Follow-up questions.** A question with a *Show only if* rule stays hidden until the rule is met, and is only required while it is showing. A section whose questions are all hidden drops off the person's list, which is how the ceremony section appears only after they answer Yes to having a ceremony. If the person changes their answer so the follow-up hides again, its answer is saved as blank. List several answers with commas (`Toast or comments = Toast, Comments`). For more than one rule, put each on its own line in the cell (Alt+Enter) or separate them with `;`; the question shows when any rule is met. The question name must match the Question column exactly, apart from capitals. A rule with a misspelled question name is ignored, so that question is asked of everyone.

**Song questions.** A Song question searches Spotify the same way the song request page does, using that page's existing search. The person picks a result or types in a song that is not listed. The answer is saved as `Title — Artist`. If the question's Options cell says `No preference`, they can choose that instead; the first dance, father/daughter, and mother/son songs start without it, so those need an actual song.

**Name pairs questions.** A Name pairs question is a numbered list of two names side by side, used for the bridesmaids and groomsmen: "Bridesmaid #1" and "Groomsman #1", and so on. The person starts with 3 pairs and can add more, up to 7. Added pairs can be removed again, and removing one that has names typed in asks first. Either box in a pair can be left empty. When the question is required, one name anywhere in the list answers it. The whole list is saved in one cell, a pair per line: `Bridesmaid #1: Cara Diaz | Groomsman #1: Dev Shah`.

**Sections with nothing required.** A section whose questions are all optional, such as Additional comments, never gets a check and does not hold up submitting. It reads "Optional" until something is typed in it.

Reorder rows to reorder the form. If you reword a question, new answers go in a new Responses column with the new wording and the earlier answers stay in the old column. Deleting a question never deletes answers already collected.

## Pricing and other settings

The **Pricing** tab is the price list shown on the form: one row per service, with its price and an optional line of details. Prices appear exactly as typed, so include the `$`. Empty the tab to show no price list. The heading and the line under it are *Pricing title* and *Pricing note* in the Settings tab. Everyone with a form sees the same list.

The **Settings** tab also holds the page title, welcome message, thank-you message (shown after a form is submitted), contact info, tagline, the form link used to build each person's link, and the master ID.

## Changing the script later

After editing `Code.gs` in Apps Script: Deploy → Manage deployments → select the deployment → Edit → Version: **New version** → Deploy. Editing the existing deployment keeps the same URL. Editing the Questions, Settings, Pricing, or Invites tabs never needs this.

## What to know

- **The code is the key.** Anyone who has a person's link can read and change that form's answers, and no other form's. Generated codes are random 10-character strings, so they cannot realistically be guessed.
- **An ID is a name tag, not a password.** It says who made a change. Someone who has a form's code and learns another ID for it could save under that ID. The master ID is the same: with a form's code it opens that form as you. Change *Master ID* in Settings if you would rather it not be the default.
- **Keep the column order** in the Invites, Responses, and Changed by tabs. You can add your own columns to the right of Invites (notes, package, deposit).
- **Nothing is saved until the person presses Save in a section.** Going back with unsaved changes asks them to confirm first, and so does closing the tab.
- **Required questions do not block saving.** They decide when a section gets its green check and when the form can be submitted.
- **Only changed answers are sent.** If two people have the form open, one person's save does not undo the other's changes to different answers. Each sees the other's changes the next time they open or reload the form.
- Run the backend tests with `npm test`, and preview the form without a Google account with `npm run preview`.
