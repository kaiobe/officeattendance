# Office Attendance

Self-hosted tracker for office days and hours across an **October–September financial year**.
A direct replacement for the FY2x spreadsheet: same codes, same colours, same formulas —
plus one-tap logging, a full-year grid, and a database instead of a workbook.

---

## Deploy

### Portainer (stack)

1. **Stacks → Add stack → Repository** (or Web editor, pasting `docker-compose.yml`).
2. Set the published port if `8095` is already in use on the host.
3. Deploy. First start creates the database and imports the FY27 data from the spreadsheet.
4. Add a proxy host in Nginx Proxy Manager forwarding to `attendance` on port 8080, and open
   it there. The published port is bound to `127.0.0.1`, so `http://<host>:8095` only answers
   on the host itself (`curl localhost:8095`); see [Security](#security) to open it to the LAN.

### Command line

```bash
docker compose up -d --build
docker compose logs -f attendance      # "Seeded 365 days from the FY27 spreadsheet."
```

### A second copy for testing

`docker-compose.test.yml` is a ready-made test stack with its own container name
(`attendance_test`), port (**8096**) and volume. Deploy it as a separate stack from the
same repo and set **Compose path** to `docker-compose.test.yml`. Nothing else to
configure — leave the environment variables empty.

It gets a database entirely its own, seeded fresh from the FY27 spreadsheet, so it
cannot touch your real attendance data. To proxy it, add a separate proxy host
forwarding to `attendance_test` on port 8080.

The main `docker-compose.yml` also takes `APP_NAME` and `HOST_PORT` if you'd rather
spin up a copy that way — but they must both be set, or the copy falls back to the
production name and collides with it.

### Without Docker

Node 24+ (on Node 22 use `./run-dev.sh`, which adds the flag Node 24 has as standard):

```bash
npm start                              # http://localhost:8080
```

No npm dependencies — the server uses only Node built-ins, including `node:sqlite`.
On Windows, use `npm start` with Node 24+; the shell script is for Unix systems.

### Tests

```bash
npm test
```

Node's built-in test runner, still no dependencies. It checks every FY27 month against the
original spreadsheet (counted cell by cell, in `test/fixtures/fy27-workbook.json`), the
Victorian holidays against Business Victoria's published lists for 2025–2028, the whole API
over a throwaway database with a clock the tests control — including what happens on
1 October — and the version scheme. Regression coverage also includes malformed
backups, atomic writes in both stores, rapid edits and year navigation, browser
storage failures, and the standalone build and service worker.

The review and refactor notes are in [the October 2026 review](docs/REVIEW-2026-10-01.md).

---

## The standalone version (for colleagues)

The same app, built as a static site that runs entirely in the browser. Each
person's days and settings are stored on their own phone. There's no server,
no Docker and no account. The only thing that ever leaves the phone is an encrypted
cloud backup, if they leave it on (see below). It's built from the same code as the
server version, so fixes land in both.

### Putting it on Cloudflare

Cloudflare hosts it for free from the private repo. `wrangler.jsonc` in the repo
tells it to publish the built `dist/` folder as a static site, plus one small Worker
(`worker/index.js`) that keeps the encrypted cloud backups in a KV namespace.

1. In the Cloudflare dashboard, go to **Workers & Pages › Create application** and pick
   the Git repository option. Sign in to GitHub, give Cloudflare access to
   `kaiobe/officeattendance` only, and select it.
2. On **Set up your application**:
   - **Project name:** `officeattendance`. It must match `name` in `wrangler.jsonc`.
   - **Build command:** `npm run build:standalone`
   - **Deploy command:** `npx wrangler deploy` (the default)
   - **Preview command:** `npx wrangler preview` (the default)
   - Leave **Enable Preview builds** on and **Protect with Cloudflare Access** off.
3. **Deploy.** It builds from `main`, so merge dev into main first. The address is
   `officeattendance.<your-subdomain>.workers.dev`. Share that with your colleagues,
   or add your own domain under the Worker's **Settings › Domains & Routes**.

The KV namespace for backups (binding `BACKUPS`) is created on the first deploy and
reused on every deploy after, so there's nothing to set up. If a deploy ever fails
over KV permissions, create a namespace under **Storage & Databases › KV**, then add
its id to `wrangler.jsonc`: `"kv_namespaces": [{ "binding": "BACKUPS", "id": "…" }]`.

Every push to `main` redeploys. Pushes to other branches, like `dev`, get their own
preview address, so you can try changes before they reach anyone.

Cloudflare Pages works too (**Create application › Pages › Connect to Git**, build
command `npm run build:standalone`, output directory `dist`), but without the Worker,
so cloud backup won't work there; file backups still do.

To build it yourself: `npm run build:standalone` writes the site to `dist/`, and any
static file server can host it (without cloud backup). `npx wrangler dev` runs the
site and the Worker locally, with a local KV.
The manifest supports hosting below a subdirectory as well as at the site root.
The builder refuses source directories and unrelated nonempty output folders.
If an older `dist/` has no `.attendance-build.json` marker, keep that folder and
choose a new empty output folder (`node scripts/build-standalone.mjs dist-new`).

### What your colleagues see

- **First visit:** a setup screen asks for their public holiday state (guessed from the
  phone's time zone), day off each week, standard day, office target and usual hours.
  A new phone starts on a 5-day week of 8.75-hour days, 09:00 to 17:45
  (`public/local/defaults.js`). Cloud backup is ticked; starting shows their
  recovery code once. **Restore…** on that screen moves someone to a new
  phone, from their recovery code or a backup file.
- **After that:** it's the same app you use, with the tabs, punch button, month view and
  year grid. Backup files and CSV exports go to the phone's share sheet (Files, Drive,
  email), or a normal download on a computer.
- **Offline:** after its assets have been cached over HTTPS (or localhost), it works
  with no signal. A complete update downloads while online and takes over after all
  open app tabs/windows close. Reopen the app to use it. This keeps each page on one
  consistent release; other apps' caches are left alone.
- **Updates:** the app checks `build.json` (never cached) when it opens and when it comes
  back to the front. If a newer release is out, the version badge turns yellow; tapping
  it, or **Settings › Check for updates**, drops the offline copy and reloads from the
  site (`public/local/update.js`). Attendance in browser storage isn't touched, and
  nothing is dropped without a connection.

### Keeping their data safe

Browser storage can be cleared. iPhones in particular may clear a website's data if
it goes unused for a few weeks, unless it's been added to the home screen. So the app:

- asks the browser to keep its storage permanently;
- offers **Install app** on the setup screen where the browser can install it (Chrome on
  Android and desktop). On an iPhone it's Safari's Share › Add to Home Screen, covered in
  the colleague guide;
- with cloud backup off or failing, shows a reminder at the top of the page a week
  after starting with no backup, and a month after the last backup. **Later** puts it
  off for a week.

**Save file** in Settings › Backup is a copy they keep themselves. It's the same
format as the server version's, so a colleague's backup could be restored into a
server copy too.

Edits reload the latest stored data before writing, and browsers with Web Locks
coordinate writes across tabs. Storage failures roll back the in-memory change.
Unreadable saved data is preserved and the load-error screen offers a raw recovery
download, rather than replacing the original with an empty history. That recovery
file is for repair; it is not necessarily a valid attendance backup.

### Cloud backup

On by default, and nothing to sign up for:

- **A recovery code, not an account.** Turning it on makes a 16-character code
  (`XXXX-XXXX-XXXX-XXXX`) on the phone and shows it once to save, copy or share.
  Settings › Backup › **Show code** shows it again.
- **Encrypted on the phone.** The code is turned into two things: an id that names the
  backup, and an AES-256 key that encrypts it (HKDF-SHA-256). Only the id and the
  encrypted data are sent. The code never leaves the phone, so neither Cloudflare nor
  you can read anyone's backup, and a lost code can't be recovered.
- **Automatic.** A few seconds after each change, the whole backup is sent (changes
  close together are sent once), and again as the app goes to the background. With no
  signal it waits, says so in Settings, and sends when the connection is back.
- **Restoring.** **Restore…** asks for the code (any case, spaces or dashes) and
  replaces the phone's data with the backup. From then on that phone backs up to the
  same code.
- **Two phones on one code.** Each backup carries a revision. If another phone backed
  up since this one last did, this one doesn't overwrite it: Settings asks whether to
  **Use the cloud copy** or **Keep this phone's**.
- **Turning it off** deletes the copy in the cloud, and any passkeys for it. Turning it
  on again makes a new code.
- Backups untouched for three years expire. Each is limited to 1 MB; a year of
  attendance is about 30 KB.

### Google Drive backup

The `colleagues` branch is intended for the standalone Cloudflare deployment.
Keep the Docker stack on `main`. Point Cloudflare's production branch to
`colleagues` when ready to publish, using the existing site address and the
existing BACKUPS binding so browser data and Cloudflare restores stay available.

To enable Google Drive on the standalone site:

1. In a Google Cloud project, enable the Google Drive API, configure the OAuth
   consent screen, and create a **Web application** OAuth client. Register the
   exact HTTPS site origin plus `/drive/callback` as an authorised redirect URI.
   Add pilot users as test users during testing. Google refresh tokens can expire
   after seven days with an external OAuth app in Testing, so complete the
   consent-screen publishing steps before a wider rollout.
2. In the Cloudflare Worker's variables and secrets, set `DRIVE_ORIGIN` to the
   exact HTTPS origin, with no trailing slash, and add `DRIVE_CLIENT_ID`,
   `DRIVE_CLIENT_SECRET` and `DRIVE_COOKIE_KEY`. Store the client secret and the
   cookie key as Worker secrets. Generate the cookie key from 32 random bytes,
   encoded as unpadded base64url, for example with
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.
   Keep that key stable across deploys. Rotating it signs users out of Drive.
3. In **Settings › Backup**, connect Google Drive and turn on Drive backup.
   Save the recovery code. Backup runs after edits and retries when the app is
   online. A device creates its own encrypted file so another device's upload
   cannot overwrite it. The existing Cloudflare backup can also be used.

To restore, connect the same Google account, select **Restore from Drive**, and
enter the backup's recovery code. The app selects the newest Drive file matching
the code and asks before replacing this device's data. Disconnecting stops
uploads on this browser and leaves existing files in Drive. To revoke the
app's Google account grant, remove it in the Google Account's connections settings.

Google Drive access uses the per-file `drive.file` scope. Attendance is encrypted
before upload and the recovery code stays in the browser. The Worker holds the
refresh credential in an encrypted, HTTPS-only cookie. Colleagues can see the
encrypted file in My Drive. To open it in the app, use **Restore from Drive**.

### Passkeys

A passkey can stand in for typing the recovery code. It's saved from the recovery code
screen at setup or **Settings › Backup › Add passkey**. A new phone then restores with
**Restore… › Use a passkey**, using Face ID or a fingerprint.

- **How.** The passkey gives the site a secret only it can produce (the WebAuthn PRF
  extension), the same on every device it syncs to. From it the phone derives a lookup id
  and a key, locks the recovery code with the key, and stores the locked code under
  `/sync/key/<id>`. Restoring reverses that, then restores with the code as usual. The
  Worker never sees the secret or the code, and checks nothing: without the passkey the
  id can't be found and the code can't be opened.
- **Where it works.** iCloud Keychain (iOS and macOS 18+), Google Password Manager on
  Android, Windows Hello (from the February 2026 update), 1Password and Proton Pass.
  Not Dashlane or NordPass; Bitwarden varies. Passkeys stay within one ecosystem, so
  moving between iPhone and Android still needs the code.
- **Proved before it's kept.** Saving a passkey locks the code, uploads it, fetches it
  back and opens it. If the phone's passkeys can't give the secret, it says so, nothing
  is saved, and the passkey manager is asked to drop the useless passkey.
- **Tied to this address.** A passkey belongs to the site's domain
  (`officeattendance.<subdomain>.workers.dev`). Moving the app to another address would
  leave passkeys behind; the recovery code would still work.
- **Removing** one deletes its locked code and asks the passkey manager to drop it.
  Locked codes are re-saved monthly while the phone keeps the passkey, so they don't
  expire.

Cloudflare's free plan allows 1,000 KV writes a day across the account. Each backup is
one write, and changes made close together are sent as one, so that's ample for a team
logging their days, though not for hundreds of people.

### How it's put together

The logic that doesn't need Node lives in `public/core/`: calculations, holidays,
calendar, validation, and `service.js`, which is the whole API as plain function
calls. The server wraps that service in HTTP over SQLite (`server/app.js`). The
standalone version (`public/local/`) calls it directly over `localStorage`. Both
supply the same store interface, so there's one copy of every rule.
`scripts/build-standalone.mjs` copies `public/` to `dist/`, points the page at
`standalone.js`, and adds a service worker and Cloudflare's `_headers`. The cloud
backup is `public/local/cloud.js` (the code, encryption and sending, with retries and
the revision check), `public/local/passkey.js` (passkeys that unlock the code),
`public/local/cloud-ui.js` (the screens) and `worker/index.js` (stores what it's given,
checks the revision, never sees a key).

---

## Environment

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8080` | Port inside the container |
| `DB_FILE` | `/data/attendance.db` | SQLite file; keep it on a volume |
| `TZ_NAME` | `Australia/Melbourne` | Sets the date and punch-button time; standalone uses the device zone |
| `APP_TODAY` | unset | Testing only: pins today's date (`YYYY-MM-DD`) so date-sensitive checks repeat |

---

## Using it

**Log a day** — pick a date (arrow keys ← → also move a day, ↑ ↓ a week), tap a code. It saves immediately. On an office day, *Standard day* fills your usual 07:30–17:00.

Times are always 24-hour, whatever the computer's language settings: the boxes are
plain text that read `HH:MM`. Type a time any natural way (`930`, `9:30`, `1745`,
`5:45pm`) and it's tidied to `09:30` or `17:45` when you leave the box. Anything that
isn't a time puts the box back and says so.

**Punching in and out** is one button that does the next thing: it reads *In now* with
the current time until there's an In time, then *Out now*. Punching codes the day Office.
A line under the button confirms what was saved, with *Undo* to put the day back exactly
as it was. While you're in, the hours beside the times count up, with a live dot.

Entering a time on a blank day, a holiday or your non-working day also saves it as an office
day. **Weekends can't be changed at all**: a Saturday or Sunday opens read-only, the server
refuses edits to one, and a restore puts W back on them.

An Out earlier than the In is counted as a shift across midnight, and flagged beside the
hours in case it was a slip.

A page left open overnight catches up by itself: when it comes back into view it checks
the date with the server, so *In now* the next morning lands on the right day.

**Grid** — the whole financial year, one row per month. Today has a bright yellow ring. The current month has a soft
blue band with a blue edge and bold figures; finished months are greyed back, with their
red and green softened.
Click any cell to load it into the
log panel. **Shift-click** a second cell to select a range, then tap a code to apply it.
That's how you block out a fortnight of long service leave in two clicks. From the
keyboard, **Shift+← →** extends a day at a time. **Shift+↓** runs to the end of the work
week (the Friday) and **Shift+↑** back to its Monday; press again for another week.
**Ctrl-click** (⌘-click on a Mac) picks any days you like: Ctrl-click again to drop one,
or Ctrl+Shift-click to add a range.

A range or a set of picked days recodes only the work days in it: weekends, public
holidays and your non-working day are left as they are, so the leave doesn't inflate the
day counts. Weekends show a quiet **W**. A dot in the corner of a cell means hours are recorded; a small triangle means there's a comment.
Gaps to the target are signed, the same way as the cards: +3:00 ahead, −20:45 short.

**Hours are measured against the office target.** "Office hours vs 50%" is how many hours
you're ahead or short of what the requirement asks for on the days to date: 50% of a
standard day for every work day so far. Today counts once its In and Out are both in, so
being at work doesn't read as behind. A month still to come shows nothing yet.
The exception is the phone's Today card: once you're clocked in it counts today to the
minute (a green dot by the heading), so you can watch the hours come in. Everywhere else
waits for the Out time. The
average office day is still there, but as background.

**Planning ahead.** Codes and times entered on days still to come are your plan. The month
views (the phone's Month tab, the desktop tiles' **Month** and **Full year**) and the grid
count them: hours ahead or short if the plan holds, with *so far* (where you stand today)
in the note. A planned office day with no times counts as a standard day; the planned
hours and estimates are in the card's hover text. The Today card, **Month to date** and **Year to date**
stay on days to date.

Ahead and short are a sign and a colour everywhere: **+3h15m** in green is ahead,
**−11h38m** in red is short. An office percentage below the target is red too. Hover a card for the working behind it.

**Hours are shown as time, never decimals.** Where there's room (the cards, their notes,
the log card) they read as words: *8h45m*, *45m*. In tight columns (the grid and the
phone's year list) they're compact: *8:45*, *113:55*, *+26:25*. Both round to the
minute, and a gap is worked out from the rounded figures beside it, so they always add
up. The **Standard day** setting is typed the same way: `8:45`, `8h 45m`, `845` or the
old `8.75` all mean 8 hours 45 minutes. The CSV export keeps decimal hours, which is
what a spreadsheet needs to add them up.

The grid sizes itself to the window: its day cells (20-38px) and text grow as large as
the card's width allows, then shrink if that keeps the year on one screen - the whole
page if it can, otherwise the grid down to its FY row. It won't go below 24px cells to
fit the height; on a shorter screen the page scrolls instead. Picking days doesn't
resize it; resizing the window does. From 1600px wide the log card and the totals share
the top row, so the grid starts higher up. Below about 1250px
the grid scrolls sideways with the month column pinned. Under *Days* it shows Work, Office and the
office **%**. Under *Hours* it shows Office, **H%** and
**Gap**. Like the day columns, they count everything entered, hours planned ahead
included. A planned office day with no times counts as a standard day less partial leave, and totals that
include one are in *italics*. An amber dot means some past office days have no times;
hover for how many. **All hour columns** adds the workbook's Avail and Req, plus Avg and
**Timed** (how many office days so far have times, "8 / 9"). The cells shrink to make
room for them, and the choice is kept for this browser.

**The cards** all share one layout: a label, one number, one line of figures and a bar.
Office days shows the percentage with the days ahead or short beside it. Office hours
shows the hours ahead or short. Average day length shows the average office day against the
standard.

### On a phone

The page splits into three tabs along the bottom:

- **Today** — the log card, with the punch button first, and how this month is going:
  office days against the target, and office hours ahead or short of it.
- **Month** — one month as a calendar, Monday first. Swipe sideways or use the arrows to
  change month (it crosses into the next or previous financial year); tap a day to open it
  on Today. Planned days (still to come) are faded, a dot means times are logged, and
  weekends show W. Under the
  calendar: office days and office hours against the target for that month.
  **Select** picks a range by touch: tap the first day, then the last, then a code in the
  sheet that slides up (its title gives the dates and how many work days change). As with Shift-click, only work days change. Weekends, holidays and
  your non-working day are hatched and left alone.
- **Year** — the tiles and one row per month in place of the 31-column grid: **Days %**
  (office days as a % of work days), **Days +/-** (ahead or short of the target), then
  **Hours %** (office hours as a % of available hours) and **Hours +/-**, planned days
  included. The current month has a blue highlight; past months are softly greyed.
  Opening Year brings the current month into view near the bottom, above the tab bar.
  Tap a month to open it in the Month tab.

The date heading is the date picker: tap it to choose a day. *Today* only appears when
you're on another day.

The header is one line: the name, the year picker, and (on a phone) a menu with Settings,
the theme and the version. The version badge only appears when the page is out of date;
the phone's menu then offers **Update to v…**. A Saturday or Sunday on its own shows just
its W: no codes, times or comment, since none can be changed.

### Interface copy

Screens carry figures, controls and names, not explanations. No taglines, helper text or
secondary labels: if a screen only makes sense with one, change the layout instead (a
weekend shows only its W rather than a sentence saying it's locked; an update is a button,
not a note about a badge). Workings and definitions go in `title` (hover text), which
screen readers and agents read too, and in this README. Groups that lose their visible
label keep it as `aria-label`; headings that would repeat a control stay as `.sr` text.
Feedback (*Saved*, errors, confirmations before something destructive) stays, kept short.

### Settings and theme

Settings has four sections:

- **Working pattern** saves each field as you change it. A value the server refuses is
  explained and put back. It includes the public holiday state. Changing the state or the
  non-working day moves the calendar's own days from today on, and says how many moved.
- **Appearance** sets the theme.
- **Years and calendar** adds a year, refills weekends and holidays, and clears future days.
- **Backup** has CSV export, the JSON backup and restore.

The theme is **Match device**, **Light** or **Dark**. Set it from the header button
(desktop), the menu (phone) or Settings. The choice is kept per browser.

### Installing it on your phone

It installs like an app, opening full screen from its own icon with no address bar:

- **Android (Chrome):** menu › *Install app* (or *Add to Home screen*).
- **iPhone (Safari):** Share › *Add to Home Screen*.

Long-press the icon for an **In now** shortcut, which opens on today and punches in —
asking first if an In time is already there. The manifest is fetched with your proxy
login (`crossorigin="use-credentials"`), which the password in front of the app needs;
you may be asked for that password once inside the installed app.

## The calendar fills itself

Open a financial year and it arrives already laid out: `W` on every Saturday and Sunday,
`PH` on every Victorian public holiday, and `NW` on your non-working weekday. Only the
weekdays you actually work are left blank. It fills blank days only, so a year already
holding entries still gets its calendar without any of them being touched.

The check is the calendar itself — a year missing any of its weekends hasn't been filled —
rather than a stored "done" marker, which can claim a year is finished when it never
actually got filled. So a year that missed out corrects itself on the next load.

### Which years the app offers

The year picker runs from your earliest year with anything logged (or this year, if
there's nothing earlier) to **one year past the current financial year**. A past year
holding nothing but the calendar isn't listed. That's worked out
from today's date every time, so on 1 October the new year opens by itself and the one
after it appears — nothing to do.

Only logging moves it. Opening a future year lays its calendar down, but weekends and
holidays alone don't count as data, so browsing never makes the list grow.

Going further forward is deliberate: **Settings → Add FY29** (the button names the actual
next year) takes it one year further and lays that year out. It asks first, so a misclick
can't add a year.

Going back, you can step one year before your earliest data — arrow back past 1 October —
to backfill it. A year number from nowhere, like `?fy=1` in the address bar, opens the
current year instead of laying down a calendar for 2001.

On startup the app removes calendars nobody used outside that range. That's strictly
limited to years holding nothing but weekends, non-working days and public holidays with
no times or custom notes against them — anything you logged is never touched, and a year with real entries
is always in the picker.

Precedence is **weekend → public holiday → non-working day**, matching the original
spreadsheet: a public holiday that lands on your non-working Monday reads `PH`, and one
that lands on a weekend stays `W`.

Clearing never loses the shape of the calendar. A cleared day goes back to its calendar
code: a Saturday reads `W` again, Melbourne Cup reads `PH`, your non-working Monday reads
`NW`. Only an ordinary weekday clears to empty.

**Fill weekends, public holidays & non-working days** (Settings) runs the same pass by
hand. It never overwrites a day you've already coded. After you change your non-working
weekday it also moves the `NW` days: from today on, untouched `NW` days on the old weekday
go back to blank and the new weekday is filled. Earlier ones are history and stay.

**Clear future days** (Settings, below it) wipes everything logged from tomorrow to the
end of the financial year being viewed — a planned year you'd rather redo, say. Today and
anything earlier is never touched, and neither is the calendar: weekends, public holidays
and non-working days stay, so the year keeps its shape and only your entries go. It shows
the exact range and day count before it commits.

### Public holidays

Public holidays use recurring rules (second Monday in March, first Tuesday in November,
Easter, weekend substitutes) plus dated exceptions. **Settings › Public holidays** picks the state or
territory, and changing it moves the calendar's holidays from today on. Days before
today, and anything you've logged, stay as they were. Changing the non-working day
moves NW days the same way.

Custom notes on non-working days and holidays preserve those records during a calendar
change. Automatically generated holiday names are recognised as calendar text. A public
holiday with no note at all (from the spreadsheet import, or laid out before names were
written) is given its name when the server starts.

Every state and territory is checked against the Fair Work Ombudsman's 2026 and 2027
lists. Victoria is also checked against Business Victoria's lists for 2025 to 2028, and
against the nine holidays in the original FY27 spreadsheet.

NSW's extra ANZAC Monday is currently declared for 2026 and 2027; ACT Saturday
exceptions are recorded for 2020 and 2026. These declarations are not extrapolated
to every year. Future announcements and older one-off holidays may need updates;
see the linked sources in `public/core/holidays.js`.

Some holidays make no difference to work days, so they're left out: evening-only ones
(Christmas Eve and New Year's Eve from 6 or 7 pm in Queensland, SA and the NT) and
Tasmania's public-service Easter Tuesday. Where holidays differ by region, the capital's
are used: Brisbane's Ekka, Hobart's Regatta and Show. A day that's wrong where you are can
be coded `PH` by hand, or cleared.

The exception is **AFL Grand Final Friday**. Victoria sets it each year once the AFL
releases its schedule, so it can't be derived. Confirmed dates live in
`AFL_GRAND_FINAL_FRIDAY` in `public/core/holidays.js` (2025 and 2026 so far). Any Victorian year without
one shows a note under the grid instead of a guessed date — add the year and date to that
object when it's announced, or just code the day `PH` by hand. The note's ✕ closes it in
that browser for those years.

---

## Versioning

The number in the top right of the page is the release. It comes from
`package.json`, which is the only place a version is written by hand — and not
even by hand, because `npm run bump` writes it.

```
npm run bump          # 1.1.0 -> 1.1.1
npm run bump minor    # 1.1.0 -> 1.2.0
npm run bump major    # 1.1.0 -> 2.0.0
npm run bump -- 2.0.0 # an exact version
```

| | When |
|---|---|
| **MAJOR** | The database or the API changes shape — an old backup may need thought |
| **MINOR** | A new feature, or a visible change to how something behaves |
| **PATCH** | A fix, a layout tweak, wording |

One command moves all three places at once: `package.json`, the `APP_VERSION`
constant in `public/app.js`, and a dated stub at the top of `CHANGELOG.md` for
you to fill in. They can't drift apart if nothing else ever edits them.

### Telling a stale page from a stale deploy

The release number is baked into `public/app.js`, so the page carries its own
copy. On load it compares that against the version the server reports, and the
two can only disagree when the browser is running older JavaScript than the
server is serving — a cached page.

When that happens the badge turns amber and reads `v1.1.0 → v1.2.0`. Click it
and the page reloads onto the current release.

That reload works even with a cache in front of the app. Nginx Proxy Manager's *Cache
assets*, or a CDN, can cache `.js` and `.css` by extension and ignore the app's no-store
header. So the page (never cached) loads its code from `/b/<version>-<build>/app.js`, an
address unique to each deploy. The modules' relative imports stay under the same prefix,
and the server treats `/b/<anything>/x` as `/x`. So a page that looks current *is* current,
which the old build timestamp couldn't promise: it changed on every deploy,
including the ones that changed nothing, and it said nothing at all about the
page you happened to be looking at.

`/api/health` answers the same question from outside the browser:

```bash
curl -s http://localhost:8095/api/health
{"ok":true,"today":"2026-09-29","tz":"Australia/Melbourne",
 "version":"1.1.0","build":1790664177824,"buildUtc":"2026-09-29T06:42:57.824Z"}
```

`version` is the release; `build` is the deploy, taken from the newest file in
`public/`, so two deploys of the same release are still distinguishable. The
container logs the version it started on, and warns if the page and
`package.json` have fallen out of step:

```
Office attendance v1.1.0 on http://0.0.0.0:8080
Version mismatch: public/app.js says 1.1.0, package.json says 1.2.0 - run: npm run bump
```

---

## Layout

```
server/
  index.js      entry: environment, database, startup tidy, listen, clean shutdown
  app.js        HTTP around the shared service, the page and its files
  http.js       JSON in and out, security headers, static files
  db.js         SQLite: schema, settings, days, and the store the service uses
  version.js    release number and build stamp
public/
  app.js        entry point; holds APP_VERSION
  standalone.js entry point for the standalone version
  js/           the page, one module per part: state, log card, tiles, grid, month, settings, theme
  core/         shared by the server and the standalone version:
    service.js    the API as plain calls - every route's logic
    calendar.js   which years exist, the weekend / holiday / NW calendar
    holidays.js   public holidays for every state and territory, from their rules
    calc.js       the monthly rollups - mirrors the workbook
    validate.js   every value from outside is checked here before it's stored
    codes.js, csv.js, settings.js, errors.js
  local/        the standalone version: localStorage store, first run, backups, offline,
                cloud.js + passkey.js + cloud-ui.js (encrypted cloud backup, passkeys),
                update.js (getting a newer release past the offline copy)
  manifest.webmanifest, icons/   what makes it installable on a phone
  lib/dates.js  calendar helpers shared by everything - one copy, no build
worker/index.js the Cloudflare Worker: stores the standalone version's encrypted backups in KV
test/           npm test
scripts/        bump.mjs (versions), test.mjs (test runner), build-standalone.mjs
```

## Codes

| | | Work days (requirement) | Days worked (key) | Total work days (key) |
|---|---|:--:|:--:|:--:|
| `O` | Office | ✓ | ✓ | ✓ |
| `H` | Home | ✓ | ✓ | ✓ |
| `WS` | Working sick | — | ✓ | ✓ |
| `L` | Annual leave | — | — | ✓ |
| `LOY` | Loyalty leave | — | — | ✓ |
| `PL` | Parental leave | — | — | ✓ |
| `LSL` | Long service leave | — | — | ✓ |
| `S` | Sick leave | — | — | ✓ |
| `PH` | Public holiday | — | — | — |
| `NW` | Non-working day | — | — | — |
| `W` | Weekend | — | — | — |

Each code has a light colour pair (the workbook's fills) and a dark one, in
`public/core/codes.js`. Every pair keeps its text at 4.5:1 or better against its fill.

## The maths

The tracker measures **office days and office hours** independently. Both use
Office + Home days. The configured target applies through 31 March 2027 (50% by
default). From 1 April 2027, the target is 60% of eligible days and hours.

Choose **Quarter** above the summary tiles to see quarter-to-date results and a
quarter-end projection based on the days entered so far. The financial year runs
October–September (Q1 Oct–Dec, Q2 Jan–Mar, Q3 Apr–Jun, Q4 Jul–Sep). The Quarter cards
average the monthly office-day and office-hour percentages, giving each month
with eligible work equal weight. The figures below each percentage are monthly
averages. Months without eligible work are left out. Financial-year totals still
apply the relevant target to each date.

**The monthly row** shows the same calculations for one month:

```
WORK DAYS      = days coded O or H        (working sick excluded, as in the row formula)
OFFICE DAYS    = days coded O
% DAYS         = OFFICE DAYS / WORK DAYS
REQ DAYS       = WORK DAYS × office requirement
WHOLE DAY TARGET = ceil(REQ DAYS)
GAP            = REQ DAYS − OFFICE DAYS      (positive = short)

OFFICE HRS     = Σ (OUT − IN) on office days
AVAILABLE HRS  = WORK DAYS × standard day (10.75 h) − partial leave hours
REQ HRS        = AVAILABLE HRS × office requirement
% HRS          = OFFICE HRS / AVAILABLE HRS
```

At 60%, 20 work days at 8 standard hours with no partial leave require at least
**12 office days and 96 office hours**. Twelve 6-hour office days meet the days
target and leave a 24-hour shortfall. Set your standard day length in Settings.

Only days actually coded Office or Home enter the denominator. Fill in all work
days to obtain a complete monthly result. Full-day leave, holidays, weekends, non-working
days and Working sick remain excluded, following the existing workbook.

Month/Full year include future plans and label them. Future Office days without
both times use the standard day less any partial leave as an estimate; past Office days without times
contribute zero hours and are flagged. Equal In/Out times mean a recorded zero
hours, not an estimate. The average office day uses completed days only.
Month to date is empty for a financial year that has not started. An Office day
in progress joins the to-date hours denominator when both times are recorded;
the full-month projection already includes it.

**The key totals** — shown under the grid, counted the way the workbook's key panel counts
them (the formulas are on hover):

```
Days worked        = O + H + WS
Work days          = everything except public holidays, non-working days and weekends
Counted for target = O + H
```

So a working-sick day is a day you worked and shows in the key totals, but it doesn't
inflate the denominator of the office percentage. That's the workbook's behaviour and
the app reproduces it.

Standard day, the office target before April 2027, non-working weekday and default
in/out times are all editable in **Settings**.

### Partial sick, parental or annual leave

Select an **Office** or **Home** day, open **Partial leave**, choose **Sick leave**,
**Parental leave** or **Annual leave**, enter the exact duration and select **Save leave**.
Durations accept `2:30`, `2h 30m` or `2.5` and are stored to the nearest minute.
**Remove leave** restores that day's full hours requirement. Use a full-day leave
code when the entire standard day is leave.

The day still counts as **one Office or Home day** for the days target. Only the
hours requirement changes: subtract leave hours from the standard day before
applying the office percentage. Actual office hours still come from In/Out times.

Example: on an 8-hour day, 5 hours in the office plus 3 hours sick leave counts as
one work day and one office day, contributes 5 actual office hours, and adds
`50% × (8 − 3) = 2.5 hours` to the monthly office-hours target. The Home equivalent
counts one work day and zero office days/hours, with the same 2.5-hour target.

The calendar shows combinations such as `O/S`, `H/PL` and `O/L`; on the desktop grid the
cell is split corner to corner (top right to bottom left), the day's code and colour top
left and the leave's bottom right. Open a day to see its
duration; the year legend lists partial Sick/Parental/Annual leave in hours separately
from full leave days. Editing times or switching Office/Home preserves partial
leave; choosing a full-day leave or other code removes the partial allocation.
Partial leave is edited one day at a time because its duration can vary.

JSON/file/cloud backups retain the optional `leaveCode` (`S`, `PL` or `L`) and
`leaveMinutes` fields. CSV adds `partial_leave_code` and `partial_leave_minutes`.
Existing backups without these fields import as full days. SQLite adds two
columns automatically on startup, preserving existing entries. Restore new
partial-leave backups using v2.0.0 or later; earlier releases ignore these fields.
Backups containing partial Annual leave require v2.1.0 or later.
Reducing the standard day below an existing partial-leave duration is refused
until those entries are adjusted.

---

## Data & backup

Everything lives in one SQLite file (`/data/attendance.db`, on the `attendance-data` volume).

- **Backup JSON** in Settings downloads the full history plus settings.
- **Restore backup…** reads that file back in.
- **Export CSV** gives one row per logged day for the selected FY — handy if you need to
  hand something to a manager or drop it back into Excel.

A cron-friendly backup:

```bash
docker compose exec -T attendance wget -qO- http://127.0.0.1:8080/api/export.json \
  > ~/backups/attendance-$(date +%F).json
```

---

## API

| Method | Path | |
|---|---|---|
| `GET` | `/api/state?fy=27` | Days, settings, codes and the full rollup |
| `PUT` | `/api/days` | `{"days":{"2026-10-01":{"code":"O","in":"07:30","out":"17:00"}}}` — `null` deletes |
| `PUT` | `/api/settings` | Any of the settings fields |
| `POST` | `/api/calendar-skeleton` | `{"fy":27}` — fill weekends, public holidays and non-working days |
| `POST` | `/api/add-fy` | Move the horizon on one year and lay that year out |
| `POST` | `/api/clear-future` | `{"fy":26}` — clear entries from tomorrow to that year's end |
| `GET` | `/api/export.csv?fy=27` · `/api/export.json` | Exports |
| `POST` | `/api/import` | Restore a backup — checked in full first, written in one transaction; returns `imported` and `skipped` |
| `GET` | `/api/health` | Healthcheck, plus `version`, `build` and `buildUtc` |

Every change must be sent as `content-type: application/json` (415 otherwise), a bad value
is a 400 that says what was wrong, the wrong method a 405, and an unexpected fault a 500
with the detail in the server log.

---

## Security

There is no login in the app itself — it relies on the reverse proxy in front of it.

- **The published ports are bound to the host only.** `127.0.0.1:8095:8080` and
  `127.0.0.1:8096:8080` answer on the host itself and nowhere else, because a published port
  skips the proxy and its password. The proxy reaches the containers over the Docker
  network regardless. To reach them from the LAN or Tailscale without the proxy again
  (`http://linuxserver:8095`), bind to the host's LAN IP instead (`"192.168.1.x:8095:8080"`):
  anyone who can reach that address can then read and change everything.
- **Memory.** Each container is capped at 512 MB (`mem_limit`); the app idles well under
  100 MB, so the cap only matters if something goes wrong.
- **Changes must be JSON.** A browser can't send `application/json` to another site without
  a preflight this server never approves, so another page can't quietly post a form at the
  API using the login your browser has saved. Requests the browser marks cross-site are
  refused too.
- **Headers.** Every response carries a Content-Security-Policy (scripts and styles from
  this origin only, no framing), `nosniff`, `no-referrer`, and `no-store`.
- **Exports.** CSV cells that start with `=`, `+`, `-` or `@` get a leading apostrophe, so a
  comment can't run as a formula when the file is opened in Excel.
- **Cloud backup (standalone version).** Encrypted on the phone with a key from the
  recovery code; the Worker only stores ciphertext under an id derived from the same
  code, and refuses cross-site requests, bodies that aren't an encrypted backup, and
  anything over 1 MB. An id is 256 bits from an 80-bit code, so backups can't be found
  by guessing. Passkeys add a locked copy of the code, under an id only the passkey's
  secret can produce.
- **Container.** Runs as a non-root user that can write only to `/data`, with no Linux
  capabilities and no privilege escalation.
