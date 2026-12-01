# customs-checker – Chauvet Europe

A web page that compares the invoices of an export shipment with the packing lists, builds the customs workbook
(`Invoice_Packing_<SH>.xlsx`) and drafts the email for the sender.

**Everything happens in the browser.** Documents are not sent anywhere, not stored and not read by AI.

## Put it on GitHub (once)

1. On GitHub, create a new repository called `customs-checker`.
2. Click **Add file → Upload files** and drag in **the contents** of this folder
   (`index.html`, `request.html`, `app.js`, `style.css`, `config.js`, `gate.js`, `request.js`, `password.html`, `README.md` and the folders `src`, `lib` and `img`). Click **Commit changes**.
3. Go to **Settings → Pages**. Under *Source* choose **Deploy from a branch**, branch **main**, folder **/ (root)**, and click **Save**.
4. After a minute the link appears at the top of that page, e.g. `https://<your-name>.github.io/customs-checker/`. Share it with the team.

## Access

The tool has two pages:

- **Sign in** (`index.html`): Chauvet email address (…@chauvetlighting.com, …@chauvetlighting.eu, …) + the team password.
  With **Remember me** ticked (the default), people stay signed in on that computer for 90 days; without it, only until the browser is closed (adjustable in `config.js`, `rememberDays`). The email address is filled in automatically next time.
- **Request access** (`request.html`, linked from the sign-in page): name, work email, team/reason, and a human check
  (type the characters from the image). It then opens a prepared email to the approver in `config.js` (`requestTo`,
  now dwyffels@chauvetlighting.eu). The request is sent from the person's own mailbox, so the approver can see who really asked.
  The approver replies with the password when approved.

Spam protection on the request page: a code image to type over, a hidden field that only bots fill in, a minimum time on the page,
and a limit of 5 wrong codes. Because the request is an email sent by the person themselves, nothing is ever submitted to a server.

**Change the password:** open `password.html` (e.g. `https://<your-name>.github.io/customs-checker/password.html`), type the new password,
copy the line and use it to replace the `passwordHash` line in `config.js` on GitHub. Everyone then has to sign in again.

**Important:** this is a lock on the door, not a safe. It keeps casual visitors out, but because GitHub Pages only serves plain files,
someone with technical knowledge can still read the page's code. That does not put the documents at risk: they are never sent or stored.
Real sign-in with the Chauvet Microsoft account is possible with an app registration by IT.

## Publishing an update

Upload the new files again via **Add file → Upload files** (existing files are overwritten) and click **Commit changes**.
The new version is online after a minute; the version number is shown at the bottom of the page.
Tip: ask the team to refresh the page once with **Ctrl+F5**.

## Which documents are read

| Document | Format |
|---|---|
| Chauvet Europe invoices (Sage 300, INV…) | PDF |
| Chauvet packing lists "Pallet x of y" and parts lists | PDF and Excel |
| ChamSys commercial invoices and master packing lists | PDF |
| Transfer documents (TRF / BSD / Brexit parts shipping) | PDF and Excel |
| Stock lists with pallet numbers (LOC50) | Excel |

Scanned PDFs (without text) and unknown layouts are **not** read; the page always reports this clearly.
Freight quotes are used for a few extra checks (PO numbers, consignee, pieces, weight).

## Documents the tool cannot read

- On screen, each file gets a status. **not readable (scanned?)**, **not recognised** (looks like an invoice or packing list, but the layout is unknown)
  and **error while reading** are shown in red with "please check it yourself". The result never shows a green "Everything matches" then.
- The Excel workbook gets a line per unread file on the **Errors** sheet.
- Above the email draft, a warning says that some points may be caused by the unread file.
- The button **Send to David for a check** downloads a zip with the uploaded documents, the findings and the workbook, and opens an
  email to the address in `config.js` (`troubleshootTo`, now dwyffels@chauvetlighting.eu). The user attaches the zip and clicks Send.
  Drop that zip in the Claude chat to have the tool updated for the new document type.

## Adding exceptions

- **A new layout or a new error that should be recognised:** keep the documents of that shipment and ask for an update
  (the rules are in `src/parsers.js` and `src/checks.js`).
- **A fixed HS code for an item:** open `src/hs_reference.js` on GitHub (pencil icon), add a line such as
  `"ITEMCODE": "1234567890",` and click **Commit changes**. The page then warns when a document uses another code.

## Files

| File | Contents |
|---|---|
| `index.html`, `app.js`, `style.css` | the tool and its sign-in screen |
| `request.html`, `request.js` | the request-access page |
| `config.js`, `gate.js`, `password.html` | access settings, sign-in, password tool |
| `src/core.js` | the checks and the Excel workbook (same layout as the Claude skill) |
| `src/parsers.js` | reading the document layouts |
| `src/checks.js` | the extra checks ("To check") |
| `src/hs_reference.js` | known HS codes per item |
| `src/loader.js` | getting text out of PDF and Excel files |
| `img/chauvet-logo.png` | Chauvet logo (page and Excel sheets) |
| `lib/` | open-source libraries used (pdf.js, SheetJS, ExcelJS, JSZip) with their licences |
