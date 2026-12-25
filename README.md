# Dossier

Trim, redact, merge, split, sign and edit PDFs in the browser. Files never leave the device.

    npm install
    npm run dev     # development
    npm test        # engine tests, using fake statements only
    npm run build   # static site in dist/, installable and usable offline

Several PDFs can be open at once. They sit in a tray in memory only, so closing or reloading the app clears them.

Trim and Redact delete the text, image pixels and drawings under an area. They also remove metadata,
bookmarks, attachments and hidden text copies, then reopen the result and refuse to save it if text is left.

Never commit a real PDF: `*.pdf` is ignored by git for that reason.

Licensed under AGPL-3.0-or-later, because it uses [MuPDF](https://mupdf.com). If you host or share the app,
you must offer its source code to the people who use it. Fonts are under the SIL Open Font License.
