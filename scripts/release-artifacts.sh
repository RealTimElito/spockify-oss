#!/usr/bin/env bash
# Source from publishers, then upload only PUBLICATION_FILES. No approval bypass.
stage_for_publication() {
  local release_root="$1"
  shift
  PUBLICATION_WORK="$(mktemp -d)"
  trap 'rm -rf -- "${PUBLICATION_WORK}"' EXIT
  PUBLICATION_STAGE="${PUBLICATION_WORK}/approved"
  python3 "${release_root}/scripts/release_inputs.py" stage-artifacts \
    --root "$release_root" --output "$PUBLICATION_STAGE" -- "$@" || return
  python3 "${release_root}/scripts/release_inputs.py" verify-artifacts \
    --root "$release_root" --stage "$PUBLICATION_STAGE" || return
  PUBLICATION_FILES=()
  local artifact
  for artifact in "$@"; do
    PUBLICATION_FILES+=("${PUBLICATION_STAGE}/$(basename "$artifact")")
  done
}
