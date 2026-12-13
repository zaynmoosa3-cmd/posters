#!/bin/bash
# Save a key from the clipboard as a repo secret, after checking that it works.
#
#   1. Copy the key.
#   2. bash scripts/save_key.sh tmdb     (TMDB API Key or API Read Access Token)
#      bash scripts/save_key.sh drive    (Google Cloud API key for the Drive folder)
#
# The key is read from the clipboard and is never printed. Nothing is saved
# unless TMDB or Google accepts it (add --force to save anyway).

set -u
kind="${1:-}"
force="${2:-}"
cd "$(dirname "$0")/.." || exit 1

if [ "$kind" != "tmdb" ] && [ "$kind" != "drive" ]; then
  echo "Usage: bash scripts/save_key.sh tmdb|drive"
  exit 1
fi

repo="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null)"
if [ -z "$repo" ]; then
  echo "Couldn't find the GitHub repo. Run this from the poster wall folder, signed in with 'gh auth login'."
  exit 1
fi
owner="${repo%%/*}"

key="$(pbpaste | tr -d '[:space:]')"
if [ -z "$key" ]; then
  echo "The clipboard is empty. Copy the key first, then run this again."
  exit 1
fi

out="$(mktemp)"
trap 'rm -f "$out"' EXIT

if [ "$kind" = "tmdb" ]; then
  name="TMDB_KEY"
  if [ "${#key}" -gt 40 ]; then
    what="API Read Access Token"
    code=$(curl -s -o "$out" -w '%{http_code}' -H "Authorization: Bearer $key" "https://api.themoviedb.org/3/configuration")
  else
    what="API Key"
    code=$(curl -s -o "$out" -w '%{http_code}' "https://api.themoviedb.org/3/configuration?api_key=$key")
  fi
  echo "Clipboard holds ${#key} characters; checking it with TMDB as an $what."
else
  name="DRIVE_API_KEY"
  folder="$(python3 -c 'import json; print((json.load(open("config.json")).get("drive") or {}).get("folderId") or "")')"
  if [ -z "$folder" ]; then
    echo "config.json has no drive.folderId yet."
    exit 1
  fi
  echo "Clipboard holds ${#key} characters; checking it against the Drive folder as the poster wall site."
  code=$(curl -s -o "$out" -w '%{http_code}' -H "Referer: https://$owner.github.io/" \
    "https://www.googleapis.com/drive/v3/files?q=%27$folder%27%20in%20parents&pageSize=1&fields=files(id)&key=$key")
fi

if [ "$code" = "200" ]; then
  echo "Accepted."
else
  reason="$(python3 -c '
import json, sys
try:
    d = json.load(open(sys.argv[1]))
    e = d.get("error")
    print(e.get("message") if isinstance(e, dict) else d.get("status_message") or "")
except Exception:
    print("")
' "$out")"
  echo "Rejected (HTTP $code). ${reason}"
  if [ "$kind" = "tmdb" ]; then
    echo "Copy only the key itself: the 32-character API Key, or the long API Read Access Token starting with eyJ."
  else
    echo "A brand-new Google key can take up to 5 minutes to start working. Wait a little and run this again."
  fi
  if [ "$force" != "--force" ]; then
    echo "Not saved. (To save it anyway: bash scripts/save_key.sh $kind --force)"
    exit 1
  fi
  echo "Saving anyway because of --force."
fi

printf %s "$key" | gh secret set "$name" --repo "$repo" && echo "Saved as the $name repo secret." || exit 1
gh workflow run update-posters.yml --repo "$repo" >/dev/null && echo "Started an update; the wall picks it up in about 2 minutes."
