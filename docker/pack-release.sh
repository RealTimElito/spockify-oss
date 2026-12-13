#!/usr/bin/env bash
# Build a local review candidate from committed, approved component inputs.
# Usage: VERSION=... ./docker/pack-release.sh [new-output-directory]
# This does not grant publication approval and never uploads anything.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="${VERSION:-${SPOCKIFY_VERSION:-dev}}"
[[ "$VERSION" =~ ^[A-Za-z0-9][A-Za-z0-9._+-]*$ ]] || { echo 'Invalid kit version' >&2; exit 1; }
OUTPUT="${1:-${ROOT}/dist/docker-kit-${VERSION}}"
[[ ! -e "$OUTPUT" && ! -L "$OUTPUT" ]] || { echo 'Candidate destination already exists' >&2; exit 1; }
mkdir -p "$(dirname "$OUTPUT")"
WORK="$(mktemp -d "$(dirname "$OUTPUT")/.docker-candidate.XXXXXXXX")"
trap 'rm -rf -- "${WORK}"' EXIT
python3 "${ROOT}/scripts/release_inputs.py" stage --root "$ROOT" --profile docker-kit --output "$WORK/inputs"
python3 "${ROOT}/scripts/release_inputs.py" verify --root "$ROOT" --stage "$WORK/inputs"
VERSION="$VERSION" bash "$WORK/inputs/source/docker/build-kit.sh" "$WORK/artifacts"
python3 "${ROOT}/scripts/release_inputs.py" verify --root "$ROOT" --stage "$WORK/inputs"
python3 - "$ROOT/scripts" "$WORK" <<'PY'
import json
from pathlib import Path
import sys
sys.path.insert(0, sys.argv[1])
from release_inputs import inventory, inspect_archive
work = Path(sys.argv[2])
artifacts = work / 'artifacts'
files = inventory(artifacts)
for name in files:
    inspect_archive(artifacts / name)
receipt = json.loads((work / 'inputs/.release-inputs.json').read_text())
receipt['candidate_artifacts'] = files
receipt['publication_approved'] = False
(artifacts / 'SOURCE_INPUTS.json').write_text(json.dumps(receipt, sort_keys=True, indent=2) + '\n')
PY
mv -T --no-clobber -- "$WORK/artifacts" "$OUTPUT"
[[ ! -d "$WORK/artifacts" ]] || { echo 'Candidate destination appeared during validation' >&2; exit 1; }
echo "Review candidate: $OUTPUT (publication requires committed artifact approval)"
