# Cafe Yadgaar POS

Local POS server (Node.js 22.5+, built-in SQLite). No npm packages needed.

Repository layout (must stay at the top level for the in-app updater):

- `server.js`
- `package.json`  (the `"version"` here is what the POS compares to decide whether an update exists)
- `public/`

To release a change: edit, raise `version` in `package.json`, commit and push. In the POS open
Backup & Updates and press Update now.
