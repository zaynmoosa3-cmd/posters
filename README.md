# Now Showing: a poster wall for any screen

One web link that turns any screen into a rotating movie-poster display. That includes a TV, monitor, projector, tablet or old phone.

**Your link: https://zaynmoosa3-cmd.github.io/posters/**

### Setup status
- [x] **A. GitHub hosting.** The repo, workflow and GitHub Pages are set up and the link works.
- [x] **C. Turned on.** The workflow runs on every change and once a day.
- [x] **Letterboxd.** Following `iloveletitshine`.
- [ ] **B. TMDB key** for seeds and TMDB posters: the `TMDB_KEY` repo secret.
- [x] **D. Shared Drive folder** "Poster wall" is made, shared as *Anyone with the link → Viewer*, and its ID is in `config.json`.
- [ ] **D. Drive API key**: the `DRIVE_API_KEY` repo secret. Until it's added, the QR code opens the repo's `uploads/` folder on GitHub.

---

- **Fits any screen shape.** A tall screen shows one big poster over a blurred copy of itself. A 16:9 TV shows three side by side, like a cinema lobby. A 4:3 projector shows two and an ultrawide four or five. If you turn a tablet, the layout reflows.
- **Adds posters by itself.** It reads Nat's Letterboxd feed, so every film she rates 4½★ or higher gets its poster added. If she later rates it lower, the poster comes off.
- **Anyone can add posters.** Scan the QR code on the screen and drop an image into the shared folder. It shows up within about 5 minutes and goes straight to the front. Photos work too, not just posters.
- **Every screen is set up separately.** Use the remote, keyboard or touch to choose the layout, rotation, timing, background and night mode. Each screen remembers its own choices.
- **No servers and no monthly cost.** GitHub hosts it for free, and the posters come from TMDB.

---

## 1. One-time setup

### A. Put it on GitHub (free hosting). Already done.
The repo is `zaynmoosa3-cmd/posters`. Pages is set to build from **GitHub Actions**.

### B. Get full-resolution posters (free TMDB key)
1. Make an account at themoviedb.org. Then go to **Settings → API → Create**, choose *Personal / non-commercial*, and fill in the short form.
2. Copy the **API Read Access Token** (the long one) or the **API Key**.
3. In the GitHub repo, go to **Settings → Secrets and variables → Actions → New repository secret**. Name it `TMDB_KEY` and paste the key.
   Or copy the key and run `bash scripts/save_key.sh tmdb` from this folder. It checks the key with TMDB first, saves it only if it works, and never prints it. (`bash scripts/save_key.sh drive` does the same for the Drive key.)
4. Go to **Actions → Update posters and publish → Run workflow** so the new key is used right away.

Without a key it still works. It uses the smaller posters from Letterboxd and skips the films listed in `seeds`.

### C. Turn it on. Already done.
Go to the **Actions** tab, click **Update posters and publish**, then **Run workflow** whenever you want an update right away. It also runs by itself once a day and after every change to the repo.

### D. Shared folder for uploads (optional, recommended)
This is what the on-screen QR code opens.

1. In Google Drive, make a folder (e.g. "Poster wall"). Under **Share**, add Nat as an **Editor**. Set *General access* to **Anyone with the link → Viewer** so the screens can read it.
   Anyone with the link can see what's inside. The link is long and unguessable, but don't put anything private in this folder.
2. Copy the folder ID. It's the last part of the folder's web address, after `/folders/`.
3. Go to console.cloud.google.com and create a project. Then open **APIs & Services → Library → Google Drive API → Enable**. Next, go to **Credentials → Create credentials → API key**. Edit the key:
   - *API restrictions:* **Google Drive API** only
   - *Application restrictions:* **Websites** → `https://zaynmoosa3-cmd.github.io/*`
4. Put the folder ID in `config.json` under `"drive"` → `"folderId"`. Save the API key as a repo secret named `DRIVE_API_KEY` (same place as `TMDB_KEY`), not in `config.json`: GitHub flags Google keys committed to public repos. The workflow adds the key to the published copy of `config.json`, which is safe because the key only works from your site's address. Run the workflow once; the QR code switches to the Drive folder.

**No Google account?** Drop JPG or PNG images into the repo's `uploads/` folder on GitHub (**Add file → Upload files**). They appear after the next update, a few minutes later.

---

## 2. Put it on any screen

| Screen | How |
|---|---|
| **Google TV / Android TV / Fire TV**, built into a TV or as a streaming stick in any TV, monitor or projector's HDMI port | Install **Fully Kiosk Browser** and set the Start URL to your link. Turn on *Launch on Boot* and *Keep Screen On*. The free version should cover this. Some TCL Google TVs need an extra permission before apps can start on boot; see fully-kiosk.com/docs/en/faq/tv. |
| **Samsung / LG / other smart TV** | Open the TV's web browser and go to your link. Press OK on the poster to go full screen. You'll need to reopen it after the TV is unplugged. |
| **Monitor or projector + any laptop or mini PC** | Open the link in Chrome and click once to go full screen. To have it start automatically: `chrome --kiosk https://zaynmoosa3-cmd.github.io/posters/`. |
| **iPad / iPhone / Android tablet / old phone** | Open the link, then **Share → Add to Home Screen**. Open it from the home screen and it runs full screen like an app. Keep it plugged in and turn off Auto-Lock. On an iPad, *Guided Access* locks it to this app. |
| **Raspberry Pi** | Chromium in kiosk mode at boot, pointed at the link. |
| **TV hung sideways** (portrait) | Most TVs can't turn their own picture. Press OK → *Turn picture* → 90° (or 270° if it's upside down). |

### Projector setup: XGIMI Vibe One (or any Google TV projector)
The projector runs Google TV, so it runs the poster wall by itself. You don't need a laptop or a streaming stick.

1. **Basic setup.** Plug it in, join Wi-Fi and sign in with a Google account. Point it at the wall. Autofocus and auto-keystone square up the picture.
2. **Install Fully Kiosk Browser.** First search the Play Store on the projector. If it isn't listed:
   - Install **Downloader by AFTVnews** from the Play Store.
   - In Downloader, go to fully-kiosk.com and download the latest Fully Kiosk Browser for Android.
   - When Google TV says Downloader isn't allowed to install apps, choose **Settings**, switch Downloader to **Allowed**, go back and choose **Install**. On some models this switch is under *Settings → Apps → Security & restrictions → Unknown sources*.
3. **Set up Fully Kiosk.** Menu names can differ a little between versions.
   - *Start URL:* `https://zaynmoosa3-cmd.github.io/posters/?backdrop=black`
   - Turn on *Keep Screen On*, so Google TV's screensaver doesn't cover the posters.
   - Turn on *Launch on Boot*.
4. **Stop the projector from sleeping.** In Google TV settings, set the screensaver/ambient mode and "turn off display when inactive" to **Never**. If the projector has its own auto power-off setting, turn that off too.
5. **On the poster wall,** press **OK** on the remote. Check that *Background* is **Black**: a projector shows black by sending no light, so the posters seem to float on the wall. *Fit to screen* shows three posters across.
6. **Overnight,** switch the projector off with the remote's power button. A black screen still lets some light through and keeps the fan running, so turning it off is better than relying on night mode. When it's switched back on, Fully Kiosk normally comes back. If it opens on the Google TV home screen instead, open Fully Kiosk from there, or install the free *Launch On Boot (TV)* app to open it automatically.
7. **Before wrapping it,** add `&debug` to the Start URL once and check the info in the corner:
   - the layout says `1x3`
   - "image size asked" is about 590px
   - "last key" changes when you press remote buttons

   Then remove `&debug`.

**How far from the wall?** On a 1080p projector, each of the three posters is about 82% of the picture's height. The Vibe One's throw ratio is about 1.30, meaning the picture is as wide as the distance ÷ 1.30.

- Poster height on the wall = distance ÷ 1.30 × 9/16 × 0.82 ≈ distance × 0.355. In a spreadsheet: `=A2/1.3*9/16*0.82`
- **Distance needed for a given poster height** = height ÷ 0.355. In a spreadsheet: `=B2/(9/16*0.82/1.3)`

| Poster height you want | Distance from wall | Picture diagonal |
|---|---|---|
| 2 ft (24") | 24 ÷ 0.355 ≈ 68" (5.6 ft) | about 60" |
| 2.5 ft (30") | 30 ÷ 0.355 ≈ 85" (7 ft) | about 75" |

Brightness drops as the picture gets bigger, so with a 250-lumen projector keep it at about 6–7 ft from the wall.

All screens share the same posters, and each keeps its own settings. You can run a lobby wall on the living-room TV and a single poster on a bedroom monitor at the same time.

### Using it
- **Remote or keyboard:** → next, ← back, **OK** = settings menu (↑↓ to choose, ←→ to change). On a browser that isn't full screen yet, the first OK goes full screen.
- **Touch or mouse:** the first tap goes full screen. After that, tap the right edge for next, the left edge for back and the middle for settings.
- **Settings for this screen:** Layout (*Fit to screen*, *One poster*, *Poster wall*), Turn picture, How long each poster stays, Background (*Blurred poster*, or *Black*, which is best for projectors), Night mode, Add posters (QR code), Next poster, Reset this screen.
- **Night mode:** the screen goes black from 23:30 to 08:00 (change the times in `config.json`). Pressing any button wakes it for 30 minutes. A web page can't switch off a TV's backlight, so for a true power-off, use the TV's own sleep timer.
- **Updates reach every screen by themselves.** Screens check for new posters every 5 minutes and reload when the page's code changes.

### Link options (handy for kiosk setups)
Add these to the end of the link: `?layout=wall`, `?layout=single`, `?rotate=90`, `?seconds=60`, `?backdrop=black`, `?nosleep`, `?debug`. Combine them with `&`, e.g. `…/posters/?rotate=90&seconds=300`. Anything chosen in the on-screen menu overrides the link. *Reset this screen* in the menu goes back to the link's settings.

---

## 3. `config.json` reference

| Setting | What it does |
|---|---|
| `letterboxd.username` | Whose Letterboxd feed to follow |
| `letterboxd.minRating` | Lowest rating that gets a poster on the wall (4.5 = 4½★) |
| `letterboxd.includeLiked` | Also add films she ♥'d, whatever the rating |
| `seeds` | Films that are always on the wall, e.g. `[{"title": "Mulholland Drive", "year": 2001}]`. If the wrong film gets matched, add `"tmdbId": 12345` to it (the number is in the film's themoviedb.org address). Needs the TMDB key. |
| `exclude` | Titles or TMDB IDs that should never show, e.g. `["Cats", 536869]` |
| `display.layout` | `auto` (Fit to screen), `single` or `wall` |
| `display.rotate` | `0`, `90`, `180` or `270` |
| `display.secondsPerPoster` | How long each poster stays |
| `display.backdrop` | `blur` or `black` |
| `display.maxPosters` | Most posters in rotation (newest first; seeds always stay) |
| `display.sleep` | `true` turns night mode on by default; `false` turns it off |
| `display.nightMode` | Night hours, e.g. `{"from": "23:30", "to": "08:00"}` |
| `drive.folderId` | The shared upload folder (section D). Its API key goes in the `DRIVE_API_KEY` repo secret. |
| `addPostersUrl` | Where the QR code points, if not the Drive folder |

The `display` settings are defaults for every screen. Link options and each screen's own menu choices override them.

## 4. If something's off
- **New Letterboxd ratings aren't appearing.** Check the **Actions** tab. A yellow warning saying the feed couldn't be read means Letterboxd blocked GitHub's servers. Uploads and seeds still work, and films already on the wall stay. As a fallback, run `TMDB_KEY=yourkey python3 scripts/update_posters.py` on your own computer and upload the new `posters.json` and `data/letterboxd.json`. On a Mac with python.org's Python, run `pip3 install certifi` first.
- **Letterboxd only shows her latest ~50 entries.** The wall remembers every film it has seen in `data/letterboxd.json`, so films stay on after they scroll out of the feed. Films she rated before the wall was set up won't appear until she logs them again. Add any old favourites to `seeds`.
- **Updates stopped after a couple of months.** GitHub pauses scheduled jobs in public repos with no activity for 60 days. The daily update normally counts as activity, but if it pauses, go to **Actions** and click **Enable workflow**.
- **The screen dims or sleeps.** Turn off the TV's power saving and screensaver, or turn on *Keep Screen On* in Fully Kiosk.
- **Something looks wrong.** Add `?debug` to the link, or press **D** on a keyboard. It shows the screen size, the chosen layout, what's showing and the last error.

## What's in the repo
| File | What it is |
|---|---|
| `index.html`, `app.js`, `style.css` | The display page |
| `config.json` | Your settings (above) |
| `posters.json` | The poster list, rebuilt by the workflow |
| `scripts/update_posters.py` | Builds `posters.json` from Letterboxd, seeds and `uploads/` |
| `.github/workflows/update-posters.yml` | Runs the script daily and on every change, then publishes |
| `data/` | What the script remembers between runs |
| `uploads/` | Images added through GitHub |
