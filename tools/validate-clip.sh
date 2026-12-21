#!/usr/bin/env bash
# validate-clip.sh — prove a clip is real continuous motion, not a PPT.
#
# Round 16: the old README clips were frame-burst slideshows
# (laser-firing.mp4: 3 frames at 1.5 fps; typhoon-approach.mp4: 8 frames
# at 3 fps). This validator is the gate that keeps that from shipping
# again. It exits non-zero and prints every failed check if a clip is:
#   * too short/long      (duration must be 6-10 s, ±0.05 s container slack)
#   * too low frame rate  (MP4/WebM/MOV >= 30 fps, GIF >= 24 fps;
#                          effective fps = counted frames / duration, so
#                          a lying container header cannot pass)
#   * a slideshow         (>90% of frames must be unique by decoded-frame
#                          hash, and near-exact frozen time — freezedetect
#                          at -60 dB — must be <= 10% of the duration;
#                          duplicated/padded/interpolated-PPT frames fail)
#
# Usage:
#   tools/validate-clip.sh [--expect-size WxH] <clip.mp4|clip.gif|clip.webm|clip.mov> [more...]
#
# --expect-size is opt-in (e.g. --expect-size 1920x1080 for a raw
# ?capture=<scene> WebM source, which is recorded at exactly that size).
# Without it, dimensions are reported but not gated, so valid smooth
# clips at other sizes (the 1280-wide MP4 / 960-wide GIF outputs) pass.
#
# Prints one ffprobe summary + one machine-readable metrics line per file:
#   file=... codec=... width=... height=... duration=... frames=...
#   fps=... unique_frames=... unique_ratio=... frozen_seconds=...
# then PASS/FAIL per file. Exit 0 only if every file passes.
#
# Requires ffmpeg/ffprobe.
set -uo pipefail

EXPECT_W=""
EXPECT_H=""
files=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --expect-size)
      case "${2:-}" in
        *x*) EXPECT_W="${2%%x*}"; EXPECT_H="${2##*x}" ;;
        *) echo "usage: --expect-size WxH (e.g. 1920x1080)" >&2; exit 2 ;;
      esac
      case "$EXPECT_W$EXPECT_H" in
        ''|*[!0-9]*) echo "usage: --expect-size WxH (e.g. 1920x1080)" >&2; exit 2 ;;
      esac
      shift 2 ;;
    --expect-1920x1080) EXPECT_W=1920; EXPECT_H=1080; shift ;;
    --) shift; while [ "$#" -gt 0 ]; do files+=("$1"); shift; done ;;
    --*) echo "usage: $0 [--expect-size WxH|--expect-1920x1080] <clip> [more...]" >&2; exit 2 ;;
    *) files+=("$1"); shift ;;
  esac
done

if [ "${#files[@]}" -lt 1 ]; then
  echo "usage: $0 [--expect-size WxH] <clip.mp4|clip.gif|clip.webm|clip.mov> [more...]" >&2
  exit 2
fi

# probe_field <file> <section:stream|format> <key>
probe_field() {
  ffprobe -v error -select_streams v:0 \
    -show_entries "$2=$3" -of csv=p=0 "$1" 2>/dev/null | head -n 1
}

overall=0

for file in "${files[@]}"; do
  echo "== $file"
  if [ ! -f "$file" ]; then
    echo "FAIL $file: no such file"
    overall=1
    continue
  fi

  ext="$(printf '%s' "${file##*.}" | tr '[:upper:]' '[:lower:]')"
  case "$ext" in
    gif) min_fps=24 ;;
    *)   min_fps=30 ;;
  esac

  codec="$(probe_field "$file" stream codec_name)"
  width="$(probe_field "$file" stream width)"
  height="$(probe_field "$file" stream height)"
  avg_fps_raw="$(probe_field "$file" stream avg_frame_rate)"
  duration="$(probe_field "$file" format duration)"
  # Count frames by decoding: nb_frames is absent/lying in WebM and in
  # some GIFs, and a slideshow must not pass on header claims alone.
  frames="$(ffprobe -v error -count_frames -select_streams v:0 \
    -show_entries stream=nb_read_frames -of csv=p=0 "$file" 2>/dev/null | head -n 1)"
  # MediaRecorder WebM often has no duration metadata: fall back to the
  # stream duration, then to counted frames / header frame rate.
  case "$duration" in
    ''|*[!0-9.]*)
      duration="$(probe_field "$file" stream duration)"
      case "$duration" in
        ''|*[!0-9.]*)
          duration="$(awk -v f="${frames:-0}" -v r="$avg_fps_raw" '
            BEGIN { split(r, a, "/"); fps = (a[2] > 0) ? a[1] / a[2] : 0
                    print (fps > 0 && fps <= 120) ? f / fps : 0 }')"
          ;;
      esac
      ;;
  esac

  echo "ffprobe: codec=${codec:-?} ${width:-?}x${height:-?} avg_frame_rate=${avg_fps_raw:-?} duration=${duration:-?}s counted_frames=${frames:-?}"

  # Unique decoded frames: hash every frame downscaled to 160px gray.
  # Exact repeats (PPT holds, duplicated padding) hash identically;
  # real gameplay (water, storms, camera) changes pixels every frame.
  hashes="$(ffmpeg -v error -i "$file" \
    -vf "scale=160:-2,format=gray" -f framehash -hash md5 - 2>/dev/null \
    | grep -v '^#' | awk -F', ' '{print $NF}')"
  hash_total="$(printf '%s\n' "$hashes" | grep -c . || true)"
  hash_unique="$(printf '%s\n' "$hashes" | sort -u | grep -c . || true)"

  # Near-exact frozen time (<= -60 dB frame difference for >= 0.5 s).
  frozen="$(ffmpeg -v info -i "$file" \
    -vf "freezedetect=n=-60dB:d=0.5" -f null - 2>&1 \
    | grep -o 'freeze_duration: [0-9.]*' | awk '{s += $2} END {printf "%.3f", s + 0}')"

  verdict="$(awk \
    -v duration="${duration:-0}" -v frames="${frames:-0}" \
    -v min_fps="$min_fps" -v hash_total="$hash_total" \
    -v hash_unique="$hash_unique" -v frozen="${frozen:-0}" \
    -v width="${width:-0}" -v height="${height:-0}" \
    -v expect_w="${EXPECT_W:-0}" -v expect_h="${EXPECT_H:-0}" '
    BEGIN {
      fails = ""
      fps = (duration > 0) ? frames / duration : 0
      ratio = (hash_total > 0) ? hash_unique / hash_total : 0
      if (expect_w > 0 && (width != expect_w || height != expect_h))
        fails = fails sprintf("size %dx%d != expected %dx%d (capture sources are fixed 1920x1080 landscape); ", width, height, expect_w, expect_h)
      if (duration < 5.95 || duration > 10.05)
        fails = fails sprintf("duration %.3fs outside 6-10s; ", duration)
      if (fps < min_fps)
        fails = fails sprintf("effective fps %.2f < %d (slideshow?); ", fps, min_fps)
      if (hash_total == 0)
        fails = fails "no frames decoded; "
      else if (ratio <= 0.90)
        fails = fails sprintf("unique frames %.1f%% <= 90%% (duplicated/PPT frames); ", ratio * 100)
      if (duration > 0 && frozen > duration * 0.10)
        fails = fails sprintf("frozen %.2fs > 10%% of duration; ", frozen)
      printf "fps=%.2f unique_ratio=%.4f frozen=%.3f\n", fps, ratio, frozen
      if (fails != "") { printf "FAIL %s\n", fails; exit 1 }
      print "PASS"
    }')"
  awk_status=$?

  metrics="$(printf '%s\n' "$verdict" | head -n 1)"
  echo "file=$file codec=${codec:-?} width=${width:-?} height=${height:-?} duration=${duration:-?} frames=${frames:-?} $metrics unique_frames=${hash_unique}/${hash_total} min_fps=$min_fps${EXPECT_W:+ expect_size=${EXPECT_W}x${EXPECT_H}}"
  result="$(printf '%s\n' "$verdict" | tail -n 1)"
  if [ "$awk_status" -ne 0 ] || [ "$result" != "PASS" ]; then
    echo "FAIL $file: ${result#FAIL }"
    overall=1
  else
    echo "PASS $file"
  fi
done

exit "$overall"
