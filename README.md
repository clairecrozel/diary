# Diary

A free diary app for your phone: **Daily Health** and **Daily Brain** (monthly tick-off grids), **Journal**, **Books** (read and to-read), **Keep in mind** (protein, foods to avoid, hair, skin, Gottman, Military Macro), **Roadmaps** (Art and Podcast milestones), and **Backup**.
It is a web app you install on your home screen. Your entries are stored on your device. If you turn on sync (Backup tab), a private copy is also kept online so your phone and laptop stay the same.

## Live app
**https://clairecrozel.github.io/diary/**

Open that link on your phone:
- **iPhone:** in Safari, tap **Share → Add to Home Screen**.
- **Android:** in Chrome, tap **⋮ → Install app**.

## Updating the app later
Open https://github.com/clairecrozel/diary/upload, choose all the files from the `publish` folder, and click **Commit changes**. Your phone picks up the new version the next time the app is opened (sometimes it takes two opens). Your diary entries are not touched.

## Sync
Open **Backup → Sync your phone and laptop** and sign in with the same email and password on each device. The online copy is in a free Firebase project; only the signed-in owner can read it.

## Keep a backup
Without sync, deleting the app from the home screen deletes your entries too.
Use **Backup → Save a backup** now and then and keep the file in iCloud Drive, Google Drive or Files. **Restore from a backup** brings everything back.

## Files
| File | What it does |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app: screens, design and behaviour |
| `db.js` | Saves your data on the phone (IndexedDB) |
| `sync.js`, `remote.js`, `firebase-config.js` | Keeps your devices in step through Firebase |
| `sw.js` | Makes the app work offline |
| `manifest.webmanifest`, `icon-*.png` | Home-screen name and icon |
| `*.woff2`, `brush-*.svg` | Handwriting fonts and watercolour tick shapes |
| `publish/` | The files to upload to GitHub |
| `tools/` | Only for testing on a computer: `node tools/serve.js`, then open http://localhost:5173 |
