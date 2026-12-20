#!/usr/bin/env bash
# Downloads (or takes) the Pexels hero video and produces the web-optimised files the homepage uses:
#   apps/web/public/media/hero-1080.mp4   H.264, max 1920x1080, 25 fps, no audio, fast-start, trimmed to 20 s
#   apps/web/public/media/hero-poster.jpg a still frame, shown before the video plays and when motion is reduced
# Usage:   scripts/prepare-hero-video.sh                 # downloads the default Pexels file (needs network access to videos.pexels.com)
#          scripts/prepare-hero-video.sh path/to/file.mp4  # use a file you already downloaded
# Requires ffmpeg (and curl for the download). Run it once; the outputs are committed/deployed like any other static asset.
# Source and licence: see docs/hero-video.md.
set -euo pipefail

DEFAULT_URL="https://videos.pexels.com/video-files/38736271/16457057_2560_1440_50fps.mp4"
OUT_DIR="$(cd "$(dirname "$0")/.." && pwd)/apps/web/public/media"
SRC="${1:-}"
mkdir -p "$OUT_DIR"

command -v ffmpeg >/dev/null || { echo "ffmpeg is required" >&2; exit 1; }
if [ -z "$SRC" ]; then
  SRC="$(mktemp -d)/pexels-source.mp4"
  command -v curl >/dev/null || { echo "curl is required to download" >&2; exit 1; }
  echo "Downloading $DEFAULT_URL"
  curl -fL --retry 2 -o "$SRC" "$DEFAULT_URL"
fi
[ -s "$SRC" ] || { echo "Source video not found or empty: $SRC" >&2; exit 1; }

# Skip the work when the output already exists and is newer than the source (do not process the same video repeatedly).
if [ -s "$OUT_DIR/hero-1080.mp4" ] && [ "$OUT_DIR/hero-1080.mp4" -nt "$SRC" ] && [ -z "${FORCE:-}" ]; then
  echo "hero-1080.mp4 is up to date (set FORCE=1 to rebuild)"
else
  ffmpeg -hide_banner -loglevel error -y -t 20 -i "$SRC" \
    -vf "scale='min(1920,iw)':-2:flags=lanczos,fps=25,format=yuv420p" \
    -c:v libx264 -preset slow -crf 28 -profile:v high -level 4.1 -movflags +faststart -an \
    "$OUT_DIR/hero-1080.mp4"
fi
ffmpeg -hide_banner -loglevel error -y -ss 2 -i "$SRC" -frames:v 1 -vf "scale='min(1920,iw)':-2:flags=lanczos" -q:v 4 "$OUT_DIR/hero-poster.jpg"

ls -lh "$OUT_DIR/hero-1080.mp4" "$OUT_DIR/hero-poster.jpg"
echo "Done. Keep the video under ~6 MB; re-run with a higher CRF (e.g. 30) if it is larger."
