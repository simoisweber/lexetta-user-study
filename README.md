# Word Quest: lexical complexity user study

Participants see a sentence with one highlighted word and rate how difficult that word
is for them (1–5). They log in with a nickname + password, progress is saved, and
motivation comes from random cheer animations and treasure chests with real rewards.

Runs entirely on Cloudflare: one **Worker** serves the web app (`public/`) and the API
(`src/worker.js`), and **D1** (SQLite) stores users, answers and opened chests.

## What to edit

Study content and rewards are kept apart on purpose:

| File | What it controls |
| --- | --- |
| `content/study/items.tsv` | The sentences. Columns: `id`, `sentence`, `word`, optional `occurrence` (which match of the word to highlight if it appears more than once, default 1). Tab-separated; works with Excel/Sheets "save as TSV". Lines starting with `#` are ignored. |
| `content/study/settings.json` | Minimum (100) / target (200), order (`shuffle` = own random order per person, `fixed` = file order), the question, scale labels, intro text, consent text. |
| `content/motivation/chests.json` | Chests: when they unlock (`at`), name, look, and what's inside (see `_help` in the file). |
| `content/motivation/cheers.json` | The messages every 10 words, which animations may play, leaderboard on/off. |
| `public/rewards/` | Media for rewards, e.g. `public/rewards/dog.mp4` (keep videos short and small, max 25 MB; phones like H.264 MP4). |

After editing, run `npm run check`. It validates everything (unknown words, duplicate
ids, broken chest config, missing media files) and tells you exactly which line is wrong.
`npm run deploy` runs it automatically and refuses to deploy broken content.

Things to keep in mind once the study is live:

- **Don't change an item's `id`** once people have rated it. Answers are stored by id, together with a copy of the sentence and word, so the export stays correct even if you edit or remove items later.
- **Keep reward `id`s stable.** Whoever already opened a chest keeps what they drew. Fixing a typo in a reward's title/text is fine: people see the updated wording.
- Chest contents are secret: the browser only learns what's inside once the chest is opened.

## Deploy (one-time setup)

Requires Node 18+.

```bash
npm install
npx wrangler login                       # opens the browser, log into Cloudflare
npx wrangler d1 create lexetta-study     # prints a database_id
```

1. Paste the `database_id` into `wrangler.jsonc`.
2. In `wrangler.jsonc`, uncomment `routes` and put your (sub)domain, e.g. `study.yourdomain.at`.
   The domain has to be on your Cloudflare account (DNS managed by Cloudflare); Wrangler
   creates the DNS record and certificate for you.
3. Set the admin password (anything long and random):
   ```bash
   npx wrangler secret put ADMIN_TOKEN
   ```
4. Optional: require an invite code for signing up (so strangers can't join):
   ```bash
   npx wrangler secret put INVITE_CODE
   ```
5. Deploy:
   ```bash
   npm run deploy
   ```

After that, every content change is just `npm run deploy` again (it also applies any new
database migrations).

## Admin

Open `https://<your-domain>/admin.html` and enter the `ADMIN_TOKEN`. You get:

- participants, their word counts (valid ≥ 100, done ≥ 200) and last activity,
- **which rewards each person won** (so you know who gets which snack / hug / wrap night),
- the lottery ticket list plus a "Draw a winner" button,
- CSV export of all annotations (`user_id, username, item_id, word, word_start, sentence, rating, rt_ms, …`).
  `rt_ms` is the time from the sentence appearing to the tap, excluding time spent in another app,
- password reset for people who forgot theirs.

Raw database access, if you ever need it:

```bash
npx wrangler d1 execute lexetta-study --remote --command "SELECT username, COUNT(*) FROM annotations JOIN users ON users.id = user_id GROUP BY username"
npx wrangler d1 export lexetta-study --remote --output backup.sql
```

## Local development

```bash
npm run dev     # http://localhost:8787, local database, admin token "dev-admin" (from .dev.vars)
```

`wrangler dev` needs glibc ≥ 2.35, so it runs on any recent macOS/Linux laptop but not on
older servers like RHEL 8. Deploying works everywhere.

## How it works

- `src/worker.js`: API: register/login (PBKDF2 password hashes, HttpOnly session cookie, 180 days), next item, save rating, undo last rating, open chest (reward drawn server-side, once), leaderboard, admin endpoints.
- `src/content.js`: parses and validates `content/`; shared by the Worker and `npm run check`.
- `public/`: the app (plain HTML/CSS/JS, no build step). Mobile-first, works in light and dark mode, can be added to the home screen. Keys 1–5 work on desktop.
- `migrations/`: database schema. Add a new numbered `.sql` file for schema changes; never edit applied ones.
