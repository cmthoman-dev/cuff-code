// Copies the guide's watch pictures (drawn by the app's screen tests, made-up chats only) into public/,
// so the video always uses the current screens. Run by "npm run render" and "npm run studio".
const fs = require('fs');
const path = require('path');
const from = path.join(__dirname, '..', 'docs', 'guide', 'screens');
const to = path.join(__dirname, 'public', 'screens');
fs.mkdirSync(to, { recursive: true });
for (const f of fs.readdirSync(from)) if (f.endsWith('.png')) fs.copyFileSync(path.join(from, f), path.join(to, f));
