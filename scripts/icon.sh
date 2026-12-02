#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../assets"
for s in 16 32 48 256 512; do
  magick -background none -density 384 icon.svg -resize "${s}x${s}" "icon-$s.png"
done
magick icon-16.png icon-32.png icon-48.png icon-256.png icon.ico
