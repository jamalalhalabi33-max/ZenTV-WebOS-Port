#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

node "$ROOT_DIR/scripts/package-webos.mjs" --build --pack
ls -lh "$ROOT_DIR/webos-build/out"/*.ipk
