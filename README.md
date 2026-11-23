# Diary

A free diary app for your phone: **Habits** (monthly tick-off grid), **Journal**, **Books** (read and to-read), and **Backup**.
It is a web app you install on your home screen. Your entries are stored only on your phone; nothing is uploaded.

## Put it on your phone (free, about 10 minutes, once)

1. Make a free account at github.com.
2. Click **+ → New repository**. Name it `diary`, leave it **Public**, and click **Create repository**.
3. Click **uploading an existing file**. Drag in everything from this folder (`index.html`, `app.js`, `db.js`, `styles.css`, `sw.js`, `manifest.webmanifest` and the `fonts`, `icons` and `brush` folders). Click **Commit changes**.
4. Go to **Settings → Pages**. Under "Branch" pick `main` and `/ (root)`, then click **Save**. After about a minute your app is live at `https://YOUR-USERNAME.github.io/diary/`.
5. On your phone, open that link:
   - **iPhone:** in Safari, tap **Share → Add to Home Screen**.
   - **Android:** in Chrome, tap **⋮ → Install app**.

The repository being public only means the app's code is visible. Your diary entries never go there.

## Updating the app later
Upload the changed files to the same repository the same way. Your phone picks up the new version the next time the app is opened (sometimes it takes two opens).

## Keep a backup
Your entries live inside the app on your phone. Deleting the app from the home screen deletes them too.
Use **Backup → Save a backup** now and then and keep the file in iCloud Drive, Google Drive or Files. **Restore from a backup** brings everything back.

## Files
| File | What it does |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app: screens, design and behaviour |
| `db.js` | Saves your data on the phone (IndexedDB) |
| `sw.js` | Makes the app work offline |
| `manifest.webmanifest`, `icons/` | Home-screen name and icon |
| `fonts/`, `brush/` | Handwriting fonts and watercolour tick shapes |
| `tools/` | Only for testing on a computer: `node tools/serve.js`, then open http://localhost:5173 |
