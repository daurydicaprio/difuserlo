#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
OUT_ZIP="$DIST_DIR/difuserlo-v.001.zip"

mkdir -p "$DIST_DIR"
rm -f "$OUT_ZIP"

cd "$ROOT_DIR"
zip -r -9 "$OUT_ZIP" \
  manifest.json \
  src \
  assets/icons \
  -x "*.DS_Store" "*__MACOSX*" "*.map"

echo "Packaged Chrome Web Store zip: $OUT_ZIP"
unzip -l "$OUT_ZIP"
