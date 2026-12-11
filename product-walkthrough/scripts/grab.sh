#!/bin/bash
# usage: grab.sh video outdir  (reads "name N mode" lines on stdin)
video="$1"; out="$2"
while read -r name n mode; do
  [ -z "$name" ] && continue
  t=$(( (n-1)*15 + 8 ))
  case "$mode" in
    early) crop="crop=1485:939:15:126" ;;
    late)  crop="crop=1350:846:15:210" ;;
    doc)   crop="crop=760:1000:310:80" ;;
    snag)  crop="crop=980:880:200:190" ;;
    full)  crop="null" ;;
  esac
  ffmpeg -v error -y -ss "$t" -i "$video" -frames:v 1 -vf "$crop" -q:v 2 "$out/$name.jpg"
done
