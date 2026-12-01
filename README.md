# Diary

A free diary app for your phone: **Daily Health** and **Daily Brain** (monthly tick-off grids), **Journal**, **Books** (read and to-read), **Food & Beauty** (protein, foods to avoid, hair, skin), and **Backup**.
It is a web app you install on your home screen. Your entries are stored only on your phone; nothing is uploaded.

## Live app
**https://clairecrozel.github.io/diary/**

Open that link on your phone:
- **iPhone:** in Safari, tap **Share → Add to Home Screen**.
- **Android:** in Chrome, tap **⋮ → Install app**.

## Updating the app later
Open https://github.com/clairecrozel/diary/upload, choose all the files from the `publish` folder, and click **Commit changes**. Your phone picks up the new version the next time the app is opened (sometimes it takes two opens). Your diary entries are not touched.

## Keep a backup
Your entries live inside the app on your phone. Deleting the app from the home screen deletes them too.
Use **Backup → Save a backup** now and then and keep the file in iCloud Drive, Google Drive or Files. **Restore from a backup** brings everything back.

## Files
| File | What it does |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app: screens, design and behaviour |
| `db.js` | Saves your data on the phone (IndexedDB) |
| `sw.js` | Makes the app work offline |
| `manifest.webmanifest`, `icon-*.png` | Home-screen name and icon |
| `*.woff2`, `brush-*.svg` | Handwriting fonts and watercolour tick shapes |
| `publish/` | The 17 files to upload to GitHub |
| `tools/` | Only for testing on a computer: `node tools/serve.js`, then open http://localhost:5173 |
