#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for history in active historical; do
  PHASE_0B4_HISTORY="$history" bash tests/work-sessions-phase-0b3.sh
done
