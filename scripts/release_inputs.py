#!/usr/bin/env python3
"""Stage reviewed component inputs or explicitly approved distribution bytes.

No builds, uploads, signing, or approval generation. Policies come from Git HEAD,
never an environment override or a receipt supplied alongside a binary.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

from publication_boundary import BoundaryError, MARKER, filtered_archive, git, protected, safe_name

INPUT_POLICY = "scripts/release-inputs.json"
ARTIFACT_POLICY = "scripts/release-artifacts.json"
RECEIPT = ".release-inputs.json"
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._+-]*\Z")
SHA = re.compile(r"[a-f0-9]{64}\Z")
COMMIT = re.compile(r"[a-f0-9]{40}\Z")


def document(data: bytes) -> dict:
    try:
        value = json.loads(data)
        if not isinstance(value, dict) or value.get("version") != 1:
            raise ValueError()
        return value
    except (ValueError, TypeError) as exc:
        raise BoundaryError("missing or malformed release policy/receipt") from exc


def head(root: Path) -> str:
    return git(root, "rev-parse", "HEAD").decode().strip()


def policy(root: Path, revision: str, name: str) -> dict:
    return document(git(root, "show", f"{revision}:{name}"))


def denied(name: str) -> bool:
    return (not safe_name(name) or protected(name) or
            any(p.lower() in {"private", ".private-only", ".git"} for p in Path(name).parts))


def digest(stream) -> str:
    result = hashlib.sha256()
    tail = b""
    while block := stream.read(1024 * 1024):
        if MARKER in tail + block:
            raise BoundaryError("private content in release input")
        result.update(block)
        tail = block[-len(MARKER):]
    return result.hexdigest()


def profile_spec(root: Path, revision: str, profile: str) -> dict:
    spec = policy(root, revision, INPUT_POLICY).get("profiles", {}).get(profile)
    if not isinstance(spec, dict):
        raise BoundaryError("unknown release-input profile")
    for field in ("include", "required"):
        values = spec.get(field)
        if not isinstance(values, list) or not values or any(
                not isinstance(p, str) or denied(p.rstrip("/")) for p in values):
            raise BoundaryError("invalid release-input profile")
    return spec


def selected(name: str, spec: dict) -> bool:
    # Build/cache/vendor directories must be acquired separately, not copied
    # from arbitrary private checkout output into a source-input snapshot.
    if any(p in {"node_modules", "vendor", "build", "dist", "__pycache__"} for p in Path(name).parts):
        return False
    return any(name == p or (p.endswith("/") and name.startswith(p)) for p in spec["include"])


def source_snapshot(root: Path, revision: str, profile: str, output: Path) -> dict:
    spec = profile_spec(root, revision, profile)
    files = {}
    archive = output.parent / "source.tar"
    # The same recipe supports a committed OSS export. Both forms are already
    # frozen in the public allowlist; no new OpenTest bytes are authorized.
    filtered_archive(root, archive, revision=revision, allow_exported=True)
    with tarfile.open(archive) as source:
        for member in source:
            if not selected(member.name, spec):
                continue
            if denied(member.name) or not member.isfile():
                raise BoundaryError("classified or non-regular component input")
            path = output / member.name
            path.parent.mkdir(parents=True, exist_ok=True)
            stream = source.extractfile(member)
            with path.open("xb") as target:
                shutil.copyfileobj(stream, target)
            path.chmod(member.mode & 0o755)
            with path.open("rb") as stream:
                files[member.name] = {"sha256": digest(stream), "mode": path.stat().st_mode & 0o777}
    archive.unlink()
    if any(name not in files for name in spec["required"]):
        raise BoundaryError("required approved component input missing")
    return {"version": 1, "kind": "source", "revision": revision, "profile": profile, "files": files}


def inventory(root: Path) -> dict:
    result = {}
    def unreadable(error):
        raise error
    for parent, dirs, files in os.walk(root, followlinks=False, onerror=unreadable):
        for leaf in dirs + files:
            path = Path(parent) / leaf
            name = path.relative_to(root).as_posix()
            if denied(name) or path.is_symlink():
                raise BoundaryError("classified path or link in release staging")
            if path.is_dir():
                continue
            if not path.is_file():
                raise BoundaryError("non-regular release input")
            with path.open("rb") as stream:
                result[name] = {"sha256": digest(stream), "mode": path.stat().st_mode & 0o777}
    return result


def expose(source: Path, output: Path) -> None:
    # mkdir reserves the name without overwriting a concurrently created path.
    # The completed tree remains non-publishable until the receipt moves last.
    output.mkdir(mode=0o700)
    try:
        for path in source.iterdir():
            if path.name != RECEIPT:
                path.rename(output / path.name)
        (source / RECEIPT).rename(output / RECEIPT)
    except BaseException:
        shutil.rmtree(output)
        raise


def stage_source(root: Path, profile: str, output: Path) -> None:
    revision = head(root)
    if output.exists() or output.is_symlink():
        raise BoundaryError("release destination already exists")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".release-stage-", dir=output.parent) as temporary:
        work = Path(temporary)
        stage = work / "ready"
        source = stage / "source"
        source.mkdir(parents=True)
        receipt = source_snapshot(root, revision, profile, source)
        if inventory(source) != receipt["files"]:
            raise BoundaryError("component staging changed during validation")
        (stage / RECEIPT).write_text(json.dumps(receipt, sort_keys=True, indent=2) + "\n")
        expose(stage, output)
    print(f"Validated component source: {profile}, {len(receipt['files'])} files, {revision}")


def verify_source(root: Path, stage: Path) -> None:
    if stage.is_symlink() or (stage / RECEIPT).is_symlink() or (stage / "source").is_symlink():
        raise BoundaryError("link in release staging")
    receipt = document((stage / RECEIPT).read_bytes())
    if receipt.get("kind") != "source" or receipt.get("revision") != head(root):
        raise BoundaryError("source staging must match the trusted checkout HEAD")
    with tempfile.TemporaryDirectory(prefix="release-verify-") as temporary:
        work = Path(temporary)
        expected = source_snapshot(root, receipt["revision"], receipt.get("profile"), work / "source")
        if receipt != expected or inventory(stage / "source") != expected["files"]:
            raise BoundaryError("source receipt or staged bytes differ from approved Git inputs")
    if {p.name for p in stage.iterdir()} != {RECEIPT, "source"}:
        raise BoundaryError("extra content in release staging")
    print("Validated staged source against committed inputs")


def inspect_archive(path: Path) -> None:
    # Inspect common containers without extraction. Opaque executables/installers
    # still require an independently reviewed digest; no provenance is inferred.
    limit = 2 * 1024**3
    total = 0
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as archive:
            for member in archive.infolist():
                total += member.file_size
                if denied(member.filename.rstrip("/")) or total > limit or (member.external_attr >> 16) & 0o170000 == 0o120000:
                    raise BoundaryError("unsafe or oversized release archive")
                if not member.is_dir():
                    with archive.open(member) as stream:
                        digest(stream)
    elif path.name.endswith((".tar", ".tar.gz", ".tgz")):
        with tarfile.open(path) as archive:
            for member in archive:
                total += member.size
                if denied(member.name.rstrip("/")) or total > limit or not (member.isdir() or member.isfile()):
                    raise BoundaryError("unsafe or oversized release archive")
                if member.isfile():
                    with archive.extractfile(member) as stream:
                        digest(stream)


def approvals(root: Path, revision: str) -> dict:
    records = policy(root, revision, ARTIFACT_POLICY).get("artifacts")
    if not isinstance(records, list):
        raise BoundaryError("invalid artifact approval ledger")
    result = {}
    for record in records:
        fields = {"name", "sha256", "source_commit", "inputs_sha256", "builder", "review_ref"}
        if (not isinstance(record, dict) or set(record) != fields or
                not NAME.fullmatch(record.get("name", "")) or denied(record["name"]) or
                not SHA.fullmatch(record.get("sha256", "")) or
                not COMMIT.fullmatch(record.get("source_commit", "")) or
                not SHA.fullmatch(record.get("inputs_sha256", "")) or
                not isinstance(record.get("review_ref"), str) or not record["review_ref"] or
                not isinstance(record.get("builder"), str) or not record["builder"] or
                MARKER in json.dumps(record).encode()):
            raise BoundaryError("incomplete artifact approval record")
        key = (record["name"], record["sha256"])
        if key in result:
            raise BoundaryError("duplicate artifact approval")
        result[key] = record
    return result


def stage_artifacts(root: Path, paths: list[Path], output: Path) -> None:
    revision = head(root)
    approved = approvals(root, revision)
    if output.exists() or output.is_symlink():
        raise BoundaryError("release destination already exists")
    if not paths:
        raise BoundaryError("no artifacts selected")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".release-stage-", dir=output.parent) as temporary:
        stage = Path(temporary) / "ready"
        stage.mkdir()
        records = []
        for original in paths:
            if (not NAME.fullmatch(original.name) or denied(original.name) or
                    original.is_symlink() or not original.is_file() or
                    any(p.lower() == "private" for p in original.resolve().parts)):
                raise BoundaryError("invalid or private artifact input")
            if any((p / ".private-only").exists() for p in original.resolve().parents):
                raise BoundaryError("classified artifact input")
            target = stage / original.name
            with original.open("rb") as source, target.open("xb") as dest:
                shutil.copyfileobj(source, dest)
            with target.open("rb") as stream:
                sha = digest(stream)
            record = approved.get((target.name, sha))
            if record is None:
                raise BoundaryError(f"no committed independent publication approval for {target.name!r}")
            inspect_archive(target)
            records.append(record)
        receipt = {"version": 1, "kind": "artifacts", "policy_revision": revision, "artifacts": records}
        (stage / RECEIPT).write_text(json.dumps(receipt, sort_keys=True, indent=2) + "\n")
        expose(stage, output)
    print(f"Validated {len(records)} approved artifact snapshots; receipt is not a signature")


def verify_artifacts(root: Path, stage: Path) -> None:
    if stage.is_symlink() or (stage / RECEIPT).is_symlink():
        raise BoundaryError("link in artifact staging")
    receipt = document((stage / RECEIPT).read_bytes())
    if receipt.get("kind") != "artifacts" or receipt.get("policy_revision") != head(root):
        raise BoundaryError("artifact staging must match the current approval ledger")
    records = receipt.get("artifacts", [])
    if not records:
        raise BoundaryError("empty artifact receipt")
    approved = approvals(root, head(root))
    if {p.name for p in stage.iterdir()} != {RECEIPT, *(r["name"] for r in records)}:
        raise BoundaryError("extra or missing staged artifacts")
    for record in records:
        if approved.get((record["name"], record["sha256"])) != record:
            raise BoundaryError("artifact receipt is not a committed approval")
        path = stage / record["name"]
        if path.is_symlink() or not path.is_file():
            raise BoundaryError("invalid staged artifact")
        with path.open("rb") as stream:
            if digest(stream) != record["sha256"]:
                raise BoundaryError("staged artifact digest mismatch")
        inspect_archive(path)
    print("Validated artifact snapshot against committed approval ledger")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("stage", "verify", "stage-artifacts", "verify-artifacts"))
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--profile")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--stage", type=Path)
    parser.add_argument("files", type=Path, nargs="*")
    # The public command places flags between the operation and file operands.
    # Python 3.12 argparse otherwise rejects the documented trailing -- paths.
    args = parser.parse_intermixed_args()
    try:
        root = args.root.resolve()
        if args.operation == "stage" and args.profile and args.output:
            stage_source(root, args.profile, args.output)
        elif args.operation == "verify" and args.stage:
            verify_source(root, args.stage)
        elif args.operation == "stage-artifacts" and args.output:
            stage_artifacts(root, args.files, args.output)
        elif args.operation == "verify-artifacts" and args.stage:
            verify_artifacts(root, args.stage)
        else:
            raise BoundaryError("missing release staging arguments")
    except (BoundaryError, OSError, ValueError, KeyError, TypeError, AttributeError,
            subprocess.CalledProcessError, tarfile.TarError, zipfile.BadZipFile) as exc:
        message = str(exc) if isinstance(exc, BoundaryError) else type(exc).__name__
        print(f"ERROR: publication boundary: {message}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
