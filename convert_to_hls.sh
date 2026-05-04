#!/usr/bin/env bash
# Converts all MP4 files in ./videos to HLS streams in ./videos/hls/<name>/
# Requires: ffmpeg
# Usage: bash convert_to_hls.sh

set -euo pipefail

VIDEOS_DIR="videos"
HLS_DIR="videos/hls"

command -v ffmpeg &>/dev/null || { echo "ERROR: ffmpeg not found. Install it first."; exit 1; }

mkdir -p "$HLS_DIR"

for mp4 in "$VIDEOS_DIR"/*.mp4; do
  [ -f "$mp4" ] || { echo "No MP4 files found in $VIDEOS_DIR/"; break; }

  name=$(basename "$mp4" .mp4)
  out="$HLS_DIR/$name"

  if [ -f "$out/index.m3u8" ]; then
    echo "SKIP  $name  (already converted)"
    continue
  fi

  mkdir -p "$out"
  echo "Converting $name …"

  ffmpeg -y -i "$mp4" \
    -c:v libx264 -profile:v main -level:v 3.1 -crf 22 -preset fast \
    -c:a aac -ar 44100 -b:a 128k \
    -hls_time 4 \
    -hls_playlist_type event \
    -hls_segment_filename "$out/segment%03d.ts" \
    "$out/index.m3u8" \
    -loglevel warning

  echo "  Done → $out/index.m3u8"
done

echo ""
echo "All done. HLS streams are in $HLS_DIR/"
