#!/bin/bash
# look.sh <Artboard> <out.jpg> <cols> <ground> <step>...   a step is a frame number, or name=value / name for view model input
A=$1 OUT=$2 C=$3 G=$4; shift 4; D=$(mktemp -d "$(dirname "$OUT")/bXXXX"); P=0
{ for t in "$@"; do if [[ $t =~ ^[0-9]+$ ]]; then echo "advance $((t-P))"; echo "screenshot $D/$(printf %04d $t).png"; P=$t; else echo "data $t"; fi; done; echo quit; } > $D/c.txt
rive . --artboard=$A --commands=$D/c.txt --scale=0.4 < /dev/null 2>&1 | grep -v "^ok" | head -6
N=$(ls $D/*.png | wc -l); R=$(((N+C-1)/C)); W=$(sips -g pixelWidth $(ls $D/*.png|head -1) | awk '/Width/{print $2}'); H=$(sips -g pixelHeight $(ls $D/*.png|head -1) | awk '/Height/{print $2}')
ffmpeg -nostdin -v error -y -f lavfi -i color=$G:s=$((W*C))x$((H*R)) -pattern_type glob -i "$D/*.png" -filter_complex "[1]format=rgba,tile=${C}x${R}:color=black@0[t];[0][t]overlay" -frames:v 1 "$OUT"; echo "$N frames ${W}x$H"
