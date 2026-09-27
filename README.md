# Word Quest: lexical complexity user study

Participants see a sentence with one highlighted word and rate how difficult that word
is for them (1–5). They log in with a nickname + password, progress is saved, and
motivation comes from random cheer animations and treasure chests with real rewards.

Before the first rating, everyone gives consent, enters their **age** and **mother tongue(s)**,
and takes the English **LexTALE** vocabulary test (60 items, ~5 min; Lemhöfer & Broersma, 2012,
*Behavior Research Methods* 44, 325–343, www.lextale.com). LexTALE is built into the app rather than
embedded from lextale.com, because a cross-origin iframe can't hand the score back and its session
cookie is blocked in iframes on Safari and many phones. Items appear in the official fixed order,
and the server calculates the score (% correct av, dummies excluded). Only the first attempt counts.

Runs entirely on Cloudflare: one **Worker** serves the web app (`public/`) and the API
(`src/worker.js`), and **D1** (SQLite) stores accounts, answers and opened chests.

## What to edit

Study content and rewards are kept apart on purpose:

| File | What it controls |
| --- | --- |
| `content/study/part1.tsv`, `part2.tsv` | The sentences, exactly 100 per file. Everyone does all of part 1 before part 2; within a part the order follows `order` in settings.json. Ids are stored as `part1/<id>`, so both files may contain the same ids. Columns: `id`, `sentence`, `word`, optional `occurrence` (which match of the word to highlight if it appears more than once, default 1). Tab-separated; works with Excel/Sheets "save as TSV". Lines starting with `#` are ignored. |
| `content/study/settings.json` | Minimum (100) / target (200), order (`shuffle` = own random order per person within each part, `fixed` = file order), the question, scale labels, intro text, consent text. |
| `content/lextale/en.tsv` | The official English LexTALE items in their fixed order (3 dummies, then 40 words and 20 nonwords). Don't change it; it's a standardized test. Its instructions and the profile questions' language suggestions are under `lextale` / `profile` in settings.json. |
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

Do this on your **laptop**, not over SSH: `wrangler login` opens a browser and receives
the login on `localhost` of the machine it runs on (see [Over SSH](#over-ssh) if you must).

You need **Node.js 22 or newer** (`node -v`; get it from https://nodejs.org or `nvm install 22`).

```bash
git clone git@github.com:simoisweber/lexetta-user-study.git
cd lexetta-user-study
npm install
npm run setup
```

`npm run setup` walks you through everything and is safe to re-run:

1. logs you into Cloudflare (browser window: log in, click *Allow*),
2. creates the `lexetta-study` database and writes its id into `wrangler.jsonc`,
3. asks for the hostname, e.g. `study.yourdomain.at`, and writes it into `wrangler.jsonc`
   (the domain has to be on your Cloudflare account; Cloudflare creates the DNS record and
   certificate. Leave it empty to use the free `*.workers.dev` address),
4. deploys (answer `y` when asked to apply the database migrations),
5. generates the admin token and **prints it once**. Put it in your password manager,
6. optionally sets an invite code that people need to sign up.

Then commit the updated `wrangler.jsonc` (the database id is not a secret):

```bash
git commit -am "Configure Cloudflare database and domain" && git push
```

From then on, every change (content, rewards, code) goes live with:

```bash
npm run deploy
```

Lost the admin token? `npm run setup` again and answer `y` to replacing it. To change the
invite code: `npx wrangler secret put INVITE_CODE` (remove it with `npx wrangler secret delete INVITE_CODE`).

### Over SSH

If you have to run it on a remote machine, either

- forward wrangler's login callback port when connecting: `ssh -L 8976:localhost:8976 <server>`,
  run `npx wrangler login`, and open the printed URL in your laptop's browser, or
- skip the browser login: create an API token at https://dash.cloudflare.com/profile/api-tokens
  (template *Edit Cloudflare Workers*, plus *Account → D1 → Edit*) and
  `export CLOUDFLARE_API_TOKEN=<token>` before `npm run setup`.

## Admin

Open `https://<your-domain>/admin.html` and enter the `ADMIN_TOKEN`. You get:

- **Studiendaten**: per `study_id` (no nickname) age, mother tongue, LexTALE score, word counts
  (valid ≥ 100, done ≥ 200) and last activity,
- **Belohnungen**: which rewards each *nickname* won (so you know who gets which snack / hug /
  wrap night), with no study data next to it,
- the lottery ticket list plus a "Draw a winner" button,
- CSV export of all annotations (`study_id, age, native_language, lextale_score, item_id, word, word_start, sentence, rating, rt_ms, …`).
  `rt_ms` is the time from the sentence appearing to the tap, excluding time spent in another app,
- CSV export of the individual LexTALE responses (`study_id, idx, item, is_word, answer, correct, rt_ms`; idx 0–2 are the unscored dummies),
- password reset for people who forgot theirs (you type the nickname they tell you).

### Nickname and data are kept apart

Nicknames, passwords and won rewards live in `accounts` / `chests` / `lottery_tickets`. The
research data lives in `participants` / `annotations` / `lextale_responses`, keyed by a
`study_id`: a second random UUID drawn at signup that has nothing to do with the nickname.

`accounts.study_id` is the only place the two sides meet. It is read only while serving a
logged-in request; no admin query, dashboard table or CSV export touches it. So the exports
are pseudonymous by construction, and you can hand them in without stripping anything.

The one exception is the leaderboard, which shows nicknames with word counts to everyone. A
count there can be matched against a row in **Studiendaten**. Set `leaderboard` to `false` in
`content/motivation/cheers.json` if that bothers you.

Raw database access, if you ever need it:

```bash
npx wrangler d1 execute lexetta-study --remote --command "SELECT study_id, COUNT(*) FROM annotations GROUP BY study_id"
npx wrangler d1 export lexetta-study --remote --output backup.sql
```

## Local development

```bash
npm run dev     # http://localhost:8787 with a local database; admin token: dev-admin
```

The local database lives in `.wrangler/` and is separate from the live one. `.dev.vars`
(local-only secrets) is created from `.dev.vars.example` on the first run.

`wrangler dev` needs glibc ≥ 2.35, so it runs on any recent macOS/Linux laptop but not on
older servers like RHEL 8. Deploying works everywhere.

## How it works

- `src/worker.js`: API: register/login (PBKDF2 password hashes, HttpOnly session cookie, 180 days; the session carries the account id and the study id), next item, save rating, undo last rating, open chest (reward drawn server-side, once), leaderboard, admin endpoints.
- `src/content.js`: parses and validates `content/`; shared by the Worker and `npm run check`.
- `public/`: the app (plain HTML/CSS/JS, no build step). Mobile-first, works in light and dark mode, can be added to the home screen. Keys 1–5 work on desktop.
- `migrations/`: database schema. Add a new numbered `.sql` file for schema changes; never edit applied ones.
