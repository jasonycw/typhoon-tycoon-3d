#!/usr/bin/env bash
# make-clip.sh — assemble a folder of captured frames into an MP4 + GIF.
#
# The live verification browser takes frame bursts during play (one
# screenshot every N seconds); this script turns a folder of those frames
# into a shareable clip for the README's Videos section.
#
# Usage:
#   tools/make-clip.sh <frames-dir> <fps> <output-basename> [glob]
#     frames-dir:      directory holding the frames (e.g. clips/ocean-night/frames)
#     fps:             playback fps (e.g. 10 — a 1 fps burst played at 10x)
#     output-basename: e.g. clips/ocean-night  ->  clips/ocean-night.mp4 + .gif
#     glob:            frame pattern, default "*.jpg" (use "*.png" for PNG bursts)
#
# Requires ffmpeg (already on the build machine: ffmpeg 8.1.2).
# The GIF is downscaled to 960 px wide with a 256-colour palette so it
# stays small enough for a README; the MP4 keeps full resolution.
set -euo pipefail

DIR="$1"
FPS="${2:-10}"
OUT="$3"
GLOB="${4:-*.jpg}"

if [ ! -d "$DIR" ]; then echo "no such directory: $DIR" >&2; exit 1; fi
mkdir -p "$(dirname "$OUT")"

ffmpeg -y -v error -framerate "$FPS" -pattern_type glob -i "$DIR/$GLOB" \
  -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" \
  -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$OUT.mp4"

ffmpeg -y -v error -i "$OUT.mp4" \
  -vf "fps=10,scale=960:-2:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=256[p];[s1][p]paletteuse" \
  "$OUT.gif"

echo "wrote $OUT.mp4 and $OUT.gif"
