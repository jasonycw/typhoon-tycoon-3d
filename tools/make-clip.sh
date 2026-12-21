#!/usr/bin/env bash
# make-clip.sh — turn a CONTINUOUS capture into a README MP4 + GIF.
#
# Round 16 rewrite. The old version assembled screenshot bursts played
# back at 10x, which produced PPT slideshows (3 frames at 1.5 fps,
# 8 frames at 3 fps). That path is gone: this script only accepts real
# continuous video (or a genuinely high-rate frame sequence), refuses
# low-fps / short / duplicate-frame sources, and validates its own
# output with tools/validate-clip.sh before keeping it. Nothing is
# padded with duplicated frames and nothing is interpolated.
#
# Usage:
#   # Deterministic capture from ?capture=<scene> (tools/capture-README.md):
#   tools/make-clip.sh <input.mp4> <output-basename> [options]
#     e.g. tools/make-clip.sh ~/Downloads/typhoon-laser.mp4 assets/videos/laser
#          -> assets/videos/laser.mp4 (60 fps) + assets/videos/laser.gif (24 fps)
#   # Frame-sequence archive fallback (WebCodecs unavailable in browser):
#   tools/make-clip.sh <typhoon-<scene>-frames.zip> <output-basename> [options]
#     manifest.json inside the zip carries fps/frames/size; frames are
#     assembled at exactly that fps (60) with explicit timestamps.
#
#   # Frame sequence (legacy positional form, now gated):
#   tools/make-clip.sh <frames-dir> <fps> <output-basename> [glob]
#     fps must be >= 30 and the sequence must hold >= 6 s of frames.
#     A 1 fps screenshot burst is rejected, not sped up.
#
# Options (video form):
#   --start SEC         trim start (default 0)
#   --duration SEC      clip length 6-10 s (default 8; a 6-8 s source is
#                       used whole, never padded; longer is trimmed)
#   --width PX          MP4 max width (default 1280; GIF is 960)
#   --expect-1920x1080  require the source to be exactly 1920x1080 (the
#                       fixed ?capture=<scene> size). Without it a
#                       different-sized smooth source only warns and is
#                       still converted — valid clips are not rejected
#                       for size alone.
#   --contact-sheet     also write <output-basename>-contact.jpg
#                       (8 frames, 1 per second, tiled 4x2) as evidence
#
# Source requirements (all enforced, exit non-zero otherwise):
#   duration >= 6 s, frame rate >= 30 fps, and the finished MP4/GIF must
#   pass validate-clip.sh: 6-10 s, MP4 >= 30 fps / GIF >= 24 fps,
#   > 90% unique decoded frames, <= 10% near-exact frozen time.
#   MP4 is 60 fps when the source is >= 59 fps, otherwise the source
#   rate (upconverting 30 -> 60 would duplicate half the frames and
#   fail the uniqueness gate — by design).
#
# Requires ffmpeg/ffprobe.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VALIDATE="$SCRIPT_DIR/validate-clip.sh"

usage() { sed -n '2,44p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }
die() { echo "make-clip: $*" >&2; exit 1; }

[ "$#" -ge 2 ] || { usage >&2; exit 2; }

START=0
DURATION=8
WIDTH=1280
CONTACT=0
EXPECT_1080=0
INPUT=""
OUT=""
FRAMES_DIR=""
FRAMES_FPS=""
FRAMES_GLOB="*.png"

if [ -d "$1" ]; then
  # Legacy frames-dir form: <dir> <fps> <output-basename> [glob]
  [ "$#" -ge 3 ] || { usage >&2; exit 2; }
  FRAMES_DIR="$1"; FRAMES_FPS="$2"; OUT="$3"; FRAMES_GLOB="${4:-*.png}"
else
  INPUT="$1"; OUT="$2"; shift 2
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --start)    START="${2:?--start needs seconds}"; shift 2 ;;
      --duration) DURATION="${2:?--duration needs seconds}"; shift 2 ;;
      --width)    WIDTH="${2:?--width needs pixels}"; shift 2 ;;
      --expect-1920x1080) EXPECT_1080=1; shift ;;
      --contact-sheet) CONTACT=1; shift ;;
      *) die "unknown option: $1" ;;
    esac
  done
fi

awk -v d="$DURATION" 'BEGIN { exit !(d >= 6 && d <= 10) }' \
  || die "--duration must be 6-10s (got $DURATION); clips are 6-10s, unpadded"

mkdir -p "$(dirname "$OUT")"
TMPDIR_CLIP="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_CLIP"' EXIT
SRC_MP4="$TMPDIR_CLIP/source.mp4"

# ---- frame-sequence archive (.zip from deterministic capture) ----
if [ -n "$INPUT" ]; then
  case "$(printf '%s' "$INPUT" | tr '[:upper:]' '[:lower:]')" in
    *.zip)
      [ -f "$INPUT" ] || die "no such input: $INPUT"
      command -v python3 >/dev/null || die "python3 required to read frame archive $INPUT"
      mkdir -p "$TMPDIR_CLIP/frames"
      manifest_line="$(python3 - "$INPUT" "$TMPDIR_CLIP/frames" <<'PYEOF2'
import json, sys, zipfile
zpath, dest = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(zpath) as z:
    names = z.namelist()
    if 'manifest.json' not in names:
        sys.exit('archive has no manifest.json (not a deterministic capture archive?)')
    m = json.loads(z.read('manifest.json'))
    frames = sorted(n for n in names if n.startswith('frame-'))
    if len(frames) != int(m['frames']):
        sys.exit(f"manifest says {m['frames']} frames, archive holds {len(frames)}")
    z.extractall(dest)
print(m['fps'], m['frames'], m['width'], m['height'], m['frameExt'])
PYEOF2
)" || die "could not read frame archive $INPUT (see above)"
      read -r FRAMES_FPS archive_frames archive_w archive_h archive_ext <<<"$manifest_line"
      echo "make-clip: frame archive $INPUT: $archive_frames frames at ${FRAMES_FPS}fps ${archive_w}x${archive_h} .$archive_ext"
      if [ "$EXPECT_1080" -eq 1 ] && { [ "$archive_w" != "1920" ] || [ "$archive_h" != "1080" ]; }; then
        die "archive is ${archive_w}x${archive_h}, expected fixed capture size 1920x1080 (--expect-1920x1080)"
      fi
      FRAMES_DIR="$TMPDIR_CLIP/frames"
      FRAMES_GLOB="frame-*.$archive_ext"
      INPUT=""
      ;;
  esac
fi

# ---- obtain a continuous source MP4, enforcing fps/duration gates ----
if [ -n "$FRAMES_DIR" ]; then
  awk -v f="$FRAMES_FPS" 'BEGIN { exit !(f >= 30) }' \
    || die "frames-dir fps $FRAMES_FPS < 30: that is a screenshot burst, not a video. Record continuously with ?capture=<scene> (tools/capture-README.md)."
  count="$(find "$FRAMES_DIR" -maxdepth 1 -name "$FRAMES_GLOB" | wc -l)"
  if [ "$count" -eq 0 ] && [ "$FRAMES_GLOB" = "*.png" ]; then
    for ext in webp jpg jpeg; do
      count="$(find "$FRAMES_DIR" -maxdepth 1 -name "*.$ext" | wc -l)"
      if [ "$count" -gt 0 ]; then FRAMES_GLOB="*.$ext"; break; fi
    done
  fi
  if [ "$EXPECT_1080" -eq 1 ] && [ "$count" -gt 0 ]; then
    first_frame="$(find "$FRAMES_DIR" -maxdepth 1 -name "$FRAMES_GLOB" | sort | head -n 1)"
    fw="$(ffprobe -v error -select_streams v:0 -show_entries stream=width -of csv=p=0 "$first_frame" | head -n 1)"
    fh="$(ffprobe -v error -select_streams v:0 -show_entries stream=height -of csv=p=0 "$first_frame" | head -n 1)"
    if [ "$fw" != "1920" ] || [ "$fh" != "1080" ]; then
      die "frames are ${fw:-?}x${fh:-?}, expected fixed capture size 1920x1080 (--expect-1920x1080)"
    fi
  fi
  awk -v c="$count" -v f="$FRAMES_FPS" 'BEGIN { exit !(c / f >= 6) }' \
    || die "frames-dir holds $count frames at ${FRAMES_FPS}fps = under 6s; need >= 6s of continuous frames"
  echo "make-clip: frames-dir $FRAMES_DIR: $count frames at ${FRAMES_FPS}fps"
  ffmpeg -y -v error -framerate "$FRAMES_FPS" -pattern_type glob \
    -i "$FRAMES_DIR/$FRAMES_GLOB" -t "$DURATION" \
    -vf "scale='min($WIDTH,iw)':-2" \
    -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -an "$SRC_MP4"
  SRC_FPS="$FRAMES_FPS"
else
  [ -f "$INPUT" ] || die "no such input: $INPUT"
  src_duration="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$INPUT")"
  src_fps_raw="$(ffprobe -v error -select_streams v:0 \
    -show_entries stream=avg_frame_rate -of csv=p=0 "$INPUT" | head -n 1)"
  header_fps="$(awk -v r="$src_fps_raw" 'BEGIN { split(r, a, "/"); print (a[2] > 0) ? a[1] / a[2] : 0 }')"
  # MediaRecorder WebM often has no duration metadata and an unreliable
  # frame-rate header, so derive both from counted decoded frames:
  # duration falls back to stream duration, then frames/header-fps;
  # fps is always effective (counted frames / duration), never the header.
  case "$src_duration" in
    ''|*[!0-9.]*)
      src_duration="$(ffprobe -v error -select_streams v:0 \
        -show_entries stream=duration -of csv=p=0 "$INPUT" | head -n 1)"
      ;;
  esac
  src_frames="$(ffprobe -v error -count_frames -select_streams v:0 \
    -show_entries stream=nb_read_frames -of csv=p=0 "$INPUT" | head -n 1)"
  case "$src_duration" in
    ''|*[!0-9.]*)
      src_duration="$(awk -v f="${src_frames:-0}" -v fps="$header_fps" \
        'BEGIN { print (fps > 0 && fps <= 120) ? f / fps : 0 }')"
      ;;
  esac
  SRC_FPS="$(awk -v f="${src_frames:-0}" -v d="$src_duration" \
    'BEGIN { print (d > 0) ? f / d : 0 }')"
  src_width="$(ffprobe -v error -select_streams v:0 \
    -show_entries stream=width -of csv=p=0 "$INPUT" | head -n 1)"
  src_height="$(ffprobe -v error -select_streams v:0 \
    -show_entries stream=height -of csv=p=0 "$INPUT" | head -n 1)"
  echo "make-clip: source $INPUT ${src_width:-?}x${src_height:-?} duration=${src_duration}s counted_frames=${src_frames} avg_frame_rate=$src_fps_raw (effective ${SRC_FPS} fps)"
  if [ "$src_width" != "1920" ] || [ "$src_height" != "1080" ]; then
    if [ "$EXPECT_1080" -eq 1 ]; then
      die "source is ${src_width:-?}x${src_height:-?}, expected fixed capture size 1920x1080 (--expect-1920x1080). Re-record with ?capture=<scene>; a portrait take means the capture viewport fix is not live."
    fi
    echo "make-clip: WARNING source is ${src_width:-?}x${src_height:-?}, not the fixed capture size 1920x1080; continuing (pass --expect-1920x1080 to enforce for ?capture= sources)" >&2
  fi
  awk -v d="$src_duration" 'BEGIN { exit !(d >= 5.95) }' \
    || die "source is ${src_duration}s < 6s; record a full 6-10s take (padding with duplicate frames is forbidden)"
  awk -v f="$SRC_FPS" 'BEGIN { exit !(f >= 30) }' \
    || die "source is ${SRC_FPS} fps < 30 fps: that is a slideshow/PPT, not continuous capture. Re-record with ?capture=<scene> (tools/capture-README.md)."
  # Trim, never pad: shorter-than-requested sources are used whole.
  use_duration="$(awk -v d="$src_duration" -v s="$START" -v want="$DURATION" \
    'BEGIN { avail = d - s; print (avail < want) ? avail : want }')"
  awk -v d="$use_duration" 'BEGIN { exit !(d >= 5.95) }' \
    || die "only ${use_duration}s left after --start $START; need >= 6s"
  DURATION="$use_duration"
  ffmpeg -y -v error -ss "$START" -i "$INPUT" -t "$DURATION" \
    -vf "scale='min($WIDTH,iw)':-2" \
    -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -an "$SRC_MP4"
fi

# ---- encode MP4 (60 fps if source allows, else source rate) + GIF 24 ----
MP4_FPS="$(awk -v f="$SRC_FPS" 'BEGIN { print (f >= 59) ? 60 : int(f) }')"
echo "make-clip: encoding MP4 at ${MP4_FPS}fps, GIF at 24fps, ${DURATION}s"
ffmpeg -y -v error -i "$SRC_MP4" \
  -vf "fps=$MP4_FPS,scale=trunc(iw/2)*2:trunc(ih/2)*2" \
  -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -an \
  -movflags +faststart "$TMPDIR_CLIP/out.mp4"
ffmpeg -y -v error -i "$SRC_MP4" \
  -vf "fps=24,scale='min(960,iw)':-2:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=256:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5" \
  "$TMPDIR_CLIP/out.gif"

# ---- gate: only validated clips reach the output paths ----
echo "make-clip: validating (fps / duration / >90% unique frames / frozen time)"
if ! "$VALIDATE" "$TMPDIR_CLIP/out.mp4" "$TMPDIR_CLIP/out.gif"; then
  die "output failed validation — refusing to write $OUT.mp4/.gif (slideshow or frozen take; re-record with the tab focused)"
fi

mv "$TMPDIR_CLIP/out.mp4" "$OUT.mp4"
mv "$TMPDIR_CLIP/out.gif" "$OUT.gif"
echo "wrote $OUT.mp4 and $OUT.gif"

if [ "$CONTACT" -eq 1 ]; then
  ffmpeg -y -v error -i "$OUT.mp4" \
    -vf "fps=1,scale=320:-2,tile=4x2:margin=4:padding=4" -frames:v 1 \
    "$OUT-contact.jpg"
  echo "wrote $OUT-contact.jpg (contact sheet: 1 frame/sec, tiled 4x2)"
fi

for f in "$OUT.mp4" "$OUT.gif"; do
  ffprobe -v error -select_streams v:0 \
    -show_entries stream=codec_name,width,height,avg_frame_rate,nb_frames \
    -show_entries format=duration \
    -of default=noprint_wrappers=1 "$f" | sed "s|^|$f |"
done
