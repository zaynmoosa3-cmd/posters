#!/usr/bin/env python3
"""Build posters.json for the Now Showing poster wall.

Sources, in the order they appear on the wall:
  1. Images in uploads/ (newest first)
  2. Films from the Letterboxd feed rated at or above letterboxd.minRating
     (or liked, if letterboxd.includeLiked is true)
  3. Films listed in config.json "seeds"

Run it locally with:   TMDB_KEY=yourkey python3 scripts/update_posters.py
Without TMDB_KEY it still works: Letterboxd's own (smaller) posters are used
and seeds are skipped.

State that has to survive between runs lives in data/:
  data/letterboxd.json  every film seen in the feed, with its latest rating.
                        Letterboxd's feed only holds the most recent ~50
                        entries, so this is what keeps older films on the wall.
  data/tmdb.json        poster paths looked up on TMDB (refreshed weekly)
  data/uploads.json     when each file in uploads/ was first seen
"""

import datetime as dt
import email.utils
import hashlib
import html
import json
import os
import pathlib
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
UPLOADS = ROOT / "uploads"
WEB_IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"}
OTHER_IMAGE_EXT = {".heic", ".heif", ".tif", ".tiff", ".bmp", ".raw", ".dng"}
USER_AGENT = "Mozilla/5.0 (compatible; NowShowingPosterWall/1.0)"
TMDB_REFRESH_DAYS = 7
IN_ACTIONS = os.environ.get("GITHUB_ACTIONS") == "true"

warnings = []

try:
    # python.org builds of Python on macOS ship without CA certificates;
    # use certifi's bundle when it's installed.
    import certifi
    SSL_CONTEXT = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    SSL_CONTEXT = None


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def warn(title, message):
    warnings.append(f"{title}: {message}")
    if IN_ACTIONS:
        # Shows up as a yellow warning on the Actions run page.
        print(f"::warning title={title}::{message}")
    else:
        print(f"WARNING ({title}): {message}", file=sys.stderr)


def info(message):
    print(message)


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default
    except json.JSONDecodeError as e:
        if path.name == "config.json":
            # A typo in config.json should stop the run loudly, not wipe the wall.
            raise SystemExit(f"config.json is not valid JSON: {e}")
        warn("State file", f"{path.name} could not be read ({e}); starting it fresh.")
        return default


def save_json(path, data, compact=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        if compact:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(data, f, ensure_ascii=False, indent=2, sort_keys=True)
        f.write("\n")


def http_get(url, headers=None, timeout=25, retries=2):
    hdrs = {"User-Agent": USER_AGENT, "Accept": "*/*"}
    hdrs.update(headers or {})
    last = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=hdrs)
            with urllib.request.urlopen(req, timeout=timeout, context=SSL_CONTEXT) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            last = e
            if e.code in (401, 403, 404):
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            last = e
        time.sleep(1.5 * (attempt + 1))
    raise last


# --------------------------------------------------------------------------
# Letterboxd
# --------------------------------------------------------------------------

def local(tag):
    return tag.rsplit("}", 1)[-1]


def to_float(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def to_int(s):
    try:
        return int(str(s).strip())
    except (TypeError, ValueError):
        return None


def entry_time(fields):
    """Best timestamp for a feed entry: when it was published, else watched."""
    pub = fields.get("pubDate")
    if pub:
        try:
            return email.utils.parsedate_to_datetime(pub).astimezone(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        except (TypeError, ValueError):
            pass
    wd = fields.get("watchedDate")
    if wd and re.match(r"^\d{4}-\d{2}-\d{2}$", wd):
        return wd + "T12:00:00Z"
    return now_iso()


def bigger_letterboxd_poster(url):
    # Letterboxd resizes on the fly; ask for a larger crop. The display falls
    # back to the original URL if this size isn't served.
    return re.sub(r"-0-\d+-0-\d+-crop", "-0-1000-0-1500-crop", url)


def read_letterboxd(username):
    url = f"https://letterboxd.com/{urllib.parse.quote(username)}/rss/"
    raw = http_get(url, {"Accept": "application/rss+xml, application/xml;q=0.9, */*;q=0.8"})
    root = ET.fromstring(raw)
    entries = []
    for item in root.iter("item"):
        fields = {}
        for child in item:
            fields[local(child.tag)] = (child.text or "").strip()
        title = fields.get("filmTitle")
        if not title:
            continue  # lists and other non-film items
        link = fields.get("link", "")
        m = re.search(r"/film/([^/]+)/", link)
        slug = m.group(1) if m else re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
        poster = None
        desc = html.unescape(fields.get("description", ""))
        pm = re.search(r'<img[^>]+src="([^"]+)"', desc)
        if pm:
            poster = pm.group(1)
        entries.append({
            "title": title,
            "year": to_int(fields.get("filmYear")),
            "tmdbId": to_int(fields.get("movieId")),
            "slug": slug,
            "rating": to_float(fields.get("memberRating")),
            "liked": fields.get("memberLike", "").lower() == "yes",
            "time": entry_time(fields),
            "poster": poster,
        })
    return entries


def update_letterboxd_state(cfg_lb, state):
    username = (cfg_lb.get("username") or "").strip().lstrip("@")
    if not username:
        warn("Letterboxd", "No username in config.json (letterboxd.username), so no films were read from Letterboxd.")
        return state, "skipped"
    if state.get("username") != username:
        state = {"username": username, "films": {}}
    films = state.setdefault("films", {})
    try:
        entries = read_letterboxd(username)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            warn("Letterboxd", f"No Letterboxd account called '{username}' was found. Check letterboxd.username in config.json.")
            return state, "not-found"
        warn("Letterboxd", f"The feed couldn't be read (HTTP {e.code}). Letterboxd may be blocking GitHub's servers. Films already on the wall stay; uploads and seeds still work.")
        return state, "blocked"
    except Exception as e:  # network errors, bad XML
        warn("Letterboxd", f"The feed couldn't be read ({e.__class__.__name__}: {e}). Films already on the wall stay; uploads and seeds still work.")
        return state, "blocked"

    # Feed is newest first. Walk oldest -> newest so the newest entry wins.
    for e in sorted(entries, key=lambda x: x["time"]):
        key = f"tmdb:{e['tmdbId']}" if e["tmdbId"] else f"lb:{e['slug']}"
        rec = films.get(key, {})
        rec.update({
            "title": e["title"],
            "year": e["year"],
            "tmdbId": e["tmdbId"],
            "slug": e["slug"],
            "liked": e["liked"],
        })
        if e["poster"]:
            rec["lbPoster"] = e["poster"]
        if e["rating"] is not None:
            # A rated entry decides whether the film is on the wall. An unrated
            # rewatch doesn't remove it.
            rec["rating"] = e["rating"]
            rec["ratedAt"] = e["time"]
        rec.setdefault("firstSeen", e["time"])
        rec["lastEntry"] = e["time"]
        films[key] = rec
    info(f"Letterboxd: read {len(entries)} film entries for '{username}'; {len(films)} films known in total.")
    return state, "ok"


# --------------------------------------------------------------------------
# TMDB
# --------------------------------------------------------------------------

class TMDB:
    BASE = "https://api.themoviedb.org/3"

    def __init__(self, key, cache):
        self.key = (key or "").strip()
        self.cache = cache
        self.ok = bool(self.key)
        # The long "API Read Access Token" is a JWT (starts with eyJ); the
        # short "API Key" is 32 hex characters. Accept either.
        self.bearer = self.key.startswith("eyJ") or len(self.key) > 40

    def _get(self, path, params=None):
        params = dict(params or {})
        headers = {"Accept": "application/json"}
        if self.bearer:
            headers["Authorization"] = f"Bearer {self.key}"
        else:
            params["api_key"] = self.key
        url = f"{self.BASE}{path}"
        if params:
            url += "?" + urllib.parse.urlencode(params)
        return json.loads(http_get(url, headers))

    def check(self):
        if not self.ok:
            return False
        try:
            self._get("/configuration")
            return True
        except urllib.error.HTTPError as e:
            if e.code == 401:
                warn("TMDB", "The TMDB_KEY secret was rejected by TMDB. Re-copy the API Read Access Token (or API Key) into the repo secret.")
            else:
                warn("TMDB", f"TMDB couldn't be reached (HTTP {e.code}); using cached and Letterboxd posters.")
            self.ok = False
        except Exception as e:
            warn("TMDB", f"TMDB couldn't be reached ({e}); using cached and Letterboxd posters.")
            self.ok = False
        return False

    def movie(self, tmdb_id):
        key = str(tmdb_id)
        hit = self.cache.get(key)
        fresh = False
        if hit:
            try:
                age = dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(hit["fetched"].replace("Z", "+00:00"))
                fresh = age.days < TMDB_REFRESH_DAYS
            except (KeyError, ValueError):
                fresh = False
        if hit and (fresh or not self.ok):
            return hit
        if not self.ok:
            return None
        try:
            d = self._get(f"/movie/{tmdb_id}", {"language": "en-US"})
        except urllib.error.HTTPError as e:
            if e.code == 404:
                warn("TMDB", f"TMDB has no film with id {tmdb_id}.")
                return None
            return hit
        except Exception:
            return hit
        rec = {
            "poster": d.get("poster_path"),
            "title": d.get("title") or d.get("original_title"),
            "year": to_int((d.get("release_date") or "")[:4]),
            "fetched": now_iso(),
        }
        self.cache[key] = rec
        return rec

    def search(self, title, year=None):
        if not self.ok:
            return None
        params = {"query": title, "include_adult": "false", "language": "en-US"}
        if year:
            params["year"] = str(year)
        try:
            d = self._get("/search/movie", params)
            results = d.get("results") or []
            if not results and year:
                params.pop("year")
                results = (self._get("/search/movie", params).get("results") or [])
        except Exception as e:
            warn("TMDB", f"Search for '{title}' failed ({e}).")
            return None
        if not results:
            return None
        # Prefer an exact title match, then TMDB's own ordering.
        exact = [r for r in results if (r.get("title") or "").lower() == title.lower()]
        return (exact or results)[0].get("id")


# --------------------------------------------------------------------------
# Building the list
# --------------------------------------------------------------------------

def clean(d):
    return {k: v for k, v in d.items() if v not in (None, "", [], {})}


def build_exclusions(cfg):
    titles, ids = set(), set()
    for x in cfg.get("exclude") or []:
        if isinstance(x, int) or (isinstance(x, str) and x.strip().isdigit()):
            ids.add(int(x))
        elif isinstance(x, str) and x.strip():
            titles.add(x.strip().lower())
    return titles, ids


def is_excluded(title, tmdb_id, excl):
    titles, ids = excl
    return (title or "").strip().lower() in titles or (tmdb_id is not None and tmdb_id in ids)


def film_items(lb_state, cfg_lb, tmdb, excl):
    min_rating = float(cfg_lb.get("minRating", 4.5))
    include_liked = bool(cfg_lb.get("includeLiked", False))
    items = []
    for key, f in lb_state.get("films", {}).items():
        rating = f.get("rating")
        qualifies = (rating is not None and rating >= min_rating) or (include_liked and f.get("liked"))
        if not qualifies or is_excluded(f.get("title"), f.get("tmdbId"), excl):
            continue
        poster = None
        if f.get("tmdbId"):
            m = tmdb.movie(f["tmdbId"])
            poster = m.get("poster") if m else None
        lb = f.get("lbPoster")
        if not poster and not lb:
            continue
        items.append(clean({
            "id": key,
            "kind": "film",
            "title": f.get("title"),
            "year": f.get("year"),
            "tmdb": poster,
            "src": bigger_letterboxd_poster(lb) if lb and not poster else None,
            "fallback": lb if lb and not poster else None,
            "rating": rating,
            "liked": True if f.get("liked") else None,
            "added": f.get("ratedAt") or f.get("firstSeen"),
        }))
    items.sort(key=lambda x: x.get("added", ""), reverse=True)
    return items


def seed_items(cfg, tmdb, excl, taken):
    seeds = cfg.get("seeds") or []
    if not seeds:
        return []
    if not tmdb.ok:
        warn("Seeds", f"{len(seeds)} seed film(s) skipped: seeds need a TMDB key (the TMDB_KEY repo secret).")
        return []
    items = []
    for s in seeds:
        if isinstance(s, str):
            s = {"title": s}
        title = (s.get("title") or "").strip()
        year = to_int(s.get("year"))
        tmdb_id = to_int(s.get("tmdbId"))
        if not tmdb_id and title:
            tmdb_id = tmdb.search(title, year)
        if not tmdb_id:
            warn("Seeds", f"Couldn't find '{title}' on TMDB. Add \"tmdbId\" to that seed.")
            continue
        m = tmdb.movie(tmdb_id)
        if not m or not m.get("poster"):
            warn("Seeds", f"No poster on TMDB for '{title or tmdb_id}'.")
            continue
        key = f"tmdb:{tmdb_id}"
        if key in taken or is_excluded(m.get("title") or title, tmdb_id, excl):
            continue
        taken.add(key)
        items.append(clean({
            "id": key,
            "kind": "film",
            "seed": True,
            "title": m.get("title") or title,
            "year": m.get("year") or year,
            "tmdb": m["poster"],
        }))
    return items


def upload_items(state):
    items = []
    seen_now = {}
    if UPLOADS.is_dir():
        for p in sorted(UPLOADS.iterdir()):
            if p.name.startswith(".") or not p.is_file():
                continue
            ext = p.suffix.lower()
            if ext in OTHER_IMAGE_EXT:
                warn("Uploads", f"uploads/{p.name} is a {ext[1:].upper()} file, which browsers can't show. Save it as JPG or PNG.")
                continue
            if ext not in WEB_IMAGE_EXT:
                continue
            first = state.get(p.name) or now_iso()
            seen_now[p.name] = first
            title = re.sub(r"[-_]+", " ", p.stem).strip()
            items.append({
                "id": f"upload:{p.name}",
                "kind": "upload",
                "title": title,
                "src": "uploads/" + urllib.parse.quote(p.name),
                "added": first,
            })
    items.sort(key=lambda x: x["added"], reverse=True)
    return items, seen_now


def qr_target(cfg):
    url = (cfg.get("addPostersUrl") or "").strip()
    if url:
        return url
    drive = cfg.get("drive") or {}
    folder = (drive.get("folderId") or "").strip()
    has_key = bool((drive.get("apiKey") or os.environ.get("DRIVE_API_KEY") or "").strip())
    if folder and has_key:
        return f"https://drive.google.com/drive/folders/{folder}"
    if folder:
        warn("Drive", "The Drive folder is set, but there's no DRIVE_API_KEY repo secret yet, so screens can't read it. The QR code opens the GitHub uploads folder until the key is added.")
    repo = os.environ.get("GITHUB_REPOSITORY")
    if repo:
        return f"https://github.com/{repo}/upload/main/uploads"
    return None


def write_qr(target):
    path = ROOT / "qr.svg"
    if not target:
        if path.exists():
            path.unlink()
        return False
    try:
        import segno
    except ImportError:
        warn("QR code", "The 'segno' package isn't installed, so qr.svg wasn't refreshed (pip install segno).")
        return path.exists()
    segno.make(target, error="m").save(str(path), kind="svg", scale=10, border=2, dark="#000000", light="#ffffff", xmldecl=False, omitsize=True)
    return True


def app_version():
    # Screens reload themselves when this changes, so code updates reach
    # kiosks without anyone touching them.
    h = hashlib.sha1()
    for name in ("index.html", "app.js", "style.css", "manifest.webmanifest"):
        f = ROOT / name
        if f.exists():
            h.update(f.read_bytes())
    return h.hexdigest()[:10]


def main():
    cfg = load_json(ROOT / "config.json", {})
    cfg_lb = cfg.get("letterboxd") or {}
    excl = build_exclusions(cfg)

    lb_state = load_json(DATA / "letterboxd.json", {"username": None, "films": {}})
    tmdb_cache = load_json(DATA / "tmdb.json", {})
    upload_state = load_json(DATA / "uploads.json", {})

    tmdb = TMDB(os.environ.get("TMDB_KEY"), tmdb_cache)
    if tmdb.ok:
        tmdb.check()
    if not tmdb.ok and not os.environ.get("TMDB_KEY"):
        info("TMDB: no key, so Letterboxd's own posters are used and seeds are skipped.")

    lb_state, lb_status = update_letterboxd_state(cfg_lb, lb_state)

    uploads, upload_state = upload_items(upload_state)
    films = film_items(lb_state, cfg_lb, tmdb, excl)
    taken = {f["id"] for f in films}
    seeds = seed_items(cfg, tmdb, excl, taken)

    target = qr_target(cfg)
    has_qr = write_qr(target)

    items = uploads + films + seeds
    out = clean({
        "generated": now_iso(),
        "build": (os.environ.get("GITHUB_SHA") or "")[:7] or None,
        "appVersion": app_version(),
        "letterboxd": lb_status,
        "tmdb": tmdb.ok,
        "addPostersUrl": target if has_qr else None,
        "qr": "qr.svg" if has_qr else None,
        "counts": {"uploads": len(uploads), "films": len(films), "seeds": len(seeds)},
        "warnings": warnings,
    })
    out["items"] = items

    save_json(ROOT / "posters.json", out, compact=False)
    save_json(DATA / "letterboxd.json", lb_state)
    save_json(DATA / "tmdb.json", tmdb.cache)
    save_json(DATA / "uploads.json", upload_state)
    info(f"posters.json: {len(items)} posters ({len(uploads)} uploads, {len(films)} films, {len(seeds)} seeds).")
    if IN_ACTIONS and os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(f"### Posters: {len(items)}\n\n{len(uploads)} uploads, {len(films)} films from Letterboxd, {len(seeds)} seeds.\n\n")
            for w in warnings:
                f.write(f"- ⚠️ {w}\n")


if __name__ == "__main__":
    main()
