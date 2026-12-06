#!/usr/bin/env bash
# The test songs, about 40 s long, for the e2e flows (writes them to <dir>). The fixtures last
# 2.5 s after trimming: a song had already ended — and the next one started — before Maestro
# looked for "מתנגן: <title>", above all on the slower Android emulator. Falls back to the
# fixture itself for any format this machine's ffmpeg can't write.
# usage: long-songs.sh <dir>
set -u
OUT=$1
FIX=app/modules/shiron-audio/fixtures
mkdir -p "$OUT"
# Each song its own tune (a note every 1/RATE s, stepping through STEPS semitones from BASE Hz):
# since 0.22.0 the app drops a new song that is the same recording as one it has, by its sound,
# and the fixtures' looped tone in four formats was one recording to it (CI, iPhone).
long() { # fixture, name, base Hz, notes a second, steps, ffmpeg output args…
  local src=$1 name=$2 base=$3 rate=$4 steps=$5; shift 5
  local tune="aevalsrc=0.3*sin(2*PI*t*$base*pow(2\\,floor(mod(t*$rate\\,$steps))/12)):s=44100:d=40"
  if ! command -v ffmpeg >/dev/null || ! ffmpeg -v error -y -f lavfi -i "$tune" "$@" "$OUT/$name"; then
    echo "== long-songs: $name stays the short fixture"
    cp "$FIX/$src" "$OUT/$name"
  fi
}
long song.mp3 boker-tov.mp3 262 3 7 -c:a libmp3lame -b:a 64k
long voice-whatsapp.opus voice-whatsapp.opus 330 4 5 -ac 1 -ar 48000 -c:a libopus -b:a 32k
long tone.wma old-song.wma 392 2 9 -c:a wmav2
long video.mpg gan-party.mpg 220 5 6 -f lavfi -i color=c=blue:s=160x120:r=25:d=40 -c:v mpeg1video -c:a mp2 -f mpeg -shortest
cp "$FIX/not-audio.mp3" "$OUT/broken.mp3"
