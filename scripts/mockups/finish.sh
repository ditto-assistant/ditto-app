#!/bin/bash
# Crop the browser frame off each capture, label it, and build the 4-up.
set -euo pipefail
cd video
font=$(fc-match -f '%{file}' 'sans:bold')
label() {
  ffmpeg -v error -y -i "$1.raw.mp4" -vf "crop=824:1720:0:174,pad=824:1840:0:120:color=0x15171c,drawtext=fontfile=$font:text='$2':fontcolor=white:fontsize=44:x=(w-tw)/2:y=38,format=yuv420p" -r 60 -c:v libx264 -preset fast -crf 19 -movflags +faststart "$1.mp4"
}
label today 'Today' &
label cover 'A  Cover' &
label push 'B  Push' &
label rail 'C  Rail' &
wait
t='tpad=stop_mode=clone:stop_duration=20,scale=412:-2'
ffmpeg -v error -y -i today.mp4 -i cover.mp4 -i push.mp4 -i rail.mp4 -filter_complex "[0]$t[a];[1]$t[b];[2]$t[c];[3]$t[d];[a][b][c][d]hstack=4" -t 12 -c:v libx264 -preset fast -crf 20 -pix_fmt yuv420p -movflags +faststart all.mp4 &
for v in today cover push rail; do
  ffmpeg -v error -y -i $v.mp4 -vf 'fps=1.5,scale=200:-2,tile=9x2' -frames:v 1 $v-sheet.png &
done
wait
for v in today cover push rail; do echo "$v $(ffprobe -v error -show_entries format=duration -of csv=p=0 $v.mp4)"; done
