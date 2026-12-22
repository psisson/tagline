#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="$(node -p "JSON.parse(require('fs').readFileSync('manifest.json', 'utf8')).version")"
OUT_DIR="dist"
OUT_FILE="${OUT_DIR}/tagline-v${VERSION}.zip"

mkdir -p "$OUT_DIR"
rm -f "$OUT_FILE"

FILES=(
  manifest.json
  background.js
  sidepanel.html
  sidepanel.css
  sidepanel.js
  lib
  icons
  _locales
)

if command -v zip >/dev/null 2>&1; then
  zip -r "$OUT_FILE" "${FILES[@]}" -x "*.DS_Store" "*:Zone.Identifier"
else
  python3 - "$OUT_FILE" "${FILES[@]}" <<'PY'
import os, sys, zipfile

out_file = sys.argv[1]
entries = sys.argv[2:]

with zipfile.ZipFile(out_file, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for entry in entries:
        if os.path.isdir(entry):
            for root, _, files in os.walk(entry):
                for fname in sorted(files):
                    if fname == ".DS_Store" or fname.endswith(":Zone.Identifier"):
                        continue
                    full = os.path.join(root, fname)
                    zf.write(full, full)
        else:
            zf.write(entry, entry)
PY
fi

echo "Built ${OUT_FILE}"
