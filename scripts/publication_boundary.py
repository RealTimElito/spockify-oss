#!/usr/bin/env python3
"""Fail-closed public export of the approved OpenTest V2 snapshot.

No network, model, package installation, or publication. Policy changes require
review; this is an accidental-disclosure boundary, not protection from a writer
who can replace the exporter, policy, and CI together.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import tarfile

POLICY = "scripts/publication-allowlist.json"
MARKER = b"PRIVATE-ONLY: " + b"OPENTEST"


class BoundaryError(Exception):
    pass


def safe_name(name: str) -> bool:
    path = PurePosixPath(name)
    return bool(name) and not path.is_absolute() and all(
        part not in {"", ".", ".."} for part in name.split("/")
    ) and "\\" not in name and "\x00" not in name


def protected(name: str) -> bool:
    # Reserve OpenTest components in any package/service/docs/artifact tree.
    return any(part.lower().startswith("opentest") for part in PurePosixPath(name).parts)


def private(name: str, marked: set[str]) -> bool:
    parts = PurePosixPath(name).parts
    return parts[0].lower() == "private" or any(
        name == parent or name.startswith(parent + "/") for parent in marked
    )


def load_policy(data: bytes) -> dict:
    try:
        policy = json.loads(data)
        files = policy["files"]
        if policy["version"] != 1 or not isinstance(files, dict) or not files:
            raise ValueError()
        for name, hashes in files.items():
            if not safe_name(name) or not name.startswith(("packages/opentest/", "docs/opentest/")):
                raise ValueError()
            for field in ("source_sha256", "export_sha256"):
                digest = hashes[field]
                if not isinstance(digest, str) or len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
                    raise ValueError()
        return files
    except (KeyError, TypeError, ValueError) as exc:
        raise BoundaryError("missing or malformed public allowlist; export refused") from exc


def git(root: Path, *args: str) -> bytes:
    return subprocess.check_output(["git", "-C", str(root), *args], stderr=subprocess.PIPE)


def filtered_archive(root: Path, output: Path, *, revision: str | None = None, allow_exported: bool = False) -> None:
    # Freeze one revision, including its policy. Never read working-tree files
    # into a HEAD export (the old Makefile copy did so).
    revision = revision or git(root, "rev-parse", "HEAD").decode().strip()
    approved = load_policy(git(root, "show", f"{revision}:{POLICY}"))
    names = git(root, "ls-tree", "-r", "--name-only", "-z", revision).decode().split("\0")
    marked = {str(PurePosixPath(n).parent) for n in names if n.endswith("/.private-only")}
    if ".private-only" in names:
        raise BoundaryError("repository marked private-only; export refused")
    excluded = 0
    seen_approved = set()
    with output.open("xb") as target:
        proc = subprocess.Popen(["git", "-C", str(root), "archive", "--format=tar", revision], stdout=subprocess.PIPE)
        try:
            assert proc.stdout is not None
            with tarfile.open(fileobj=proc.stdout, mode="r|*") as source, tarfile.open(fileobj=target, mode="w|") as dest:
                for member in source:
                    name = member.name.rstrip("/")
                    if not safe_name(name):
                        raise BoundaryError("unsafe archive path; export refused")
                    if private(name, marked) or name == "sites" or name.startswith("sites/"):
                        excluded += 1
                        continue
                    if member.isdir():
                        continue  # tar extraction creates parents for regular files
                    if protected(name) and name not in approved:
                        excluded += 1
                        continue
                    if not member.isfile():
                        raise BoundaryError(f"non-regular archive entry: {name!r}")
                    stream = source.extractfile(member)
                    assert stream is not None
                    data = stream.read()
                    if MARKER in data:
                        raise BoundaryError(f"private content outside private area: {name!r}")
                    if name in approved:
                        hashes = {approved[name]["source_sha256"]}
                        if allow_exported:
                            hashes.add(approved[name]["export_sha256"])
                        if hashlib.sha256(data).hexdigest() not in hashes:
                            raise BoundaryError(f"unreviewed OpenTest content: {name!r}; public baseline is frozen")
                    if name in approved:
                        seen_approved.add(name)
                    # No symlinks/hardlinks or PAX overrides reach extraction.
                    clean = tarfile.TarInfo(name)
                    clean.size = len(data)
                    clean.mode = member.mode & 0o777
                    dest.addfile(clean, io.BytesIO(data))
            if proc.wait() != 0:
                raise BoundaryError("git archive failed; export refused")
            if seen_approved != set(approved):
                raise BoundaryError("approved OpenTest file missing from archive")
        finally:
            proc.stdout.close()
            if proc.poll() is None:
                proc.terminate()
            proc.wait()
    print(f"Publication boundary: filtered archive; {excluded} entries excluded")


def check_tree(root: Path, *, exported: bool) -> None:
    approved = load_policy((root / POLICY).read_bytes())
    if (root / "private").exists() or (root / "private").is_symlink():
        raise BoundaryError("private development tree present; publication refused. Use a validated OSS export or a separate reviewed release checkout")
    def unreadable(error: OSError) -> None:
        raise error

    for parent, dirs, files in os.walk(root, followlinks=False, onerror=unreadable):
        dirs[:] = [name for name in dirs if name != ".git"]
        for leaf in dirs + files:
            path = Path(parent) / leaf
            name = path.relative_to(root).as_posix()
            if private(name, set()):
                raise BoundaryError(f"private development tree in publication input: {name!r}")
            if leaf == ".private-only":
                raise BoundaryError(f"private classification marker: {name!r}")
            if path.is_symlink():
                # The historical private sites link is never a public input.
                if not exported and name == "sites/spockify-ide":
                    continue
                raise BoundaryError(f"symlink in publication input: {name!r}")
            if path.is_dir():
                continue
            if not path.is_file():
                raise BoundaryError(f"non-regular publication input: {name!r}")
            if protected(name) and name not in approved:
                raise BoundaryError(f"unapproved OpenTest path: {name!r}")
            digest = hashlib.sha256()
            tail = b""
            with path.open("rb") as stream:
                while block := stream.read(1024 * 1024):
                    if MARKER in tail + block:
                        raise BoundaryError(f"private content in publication input: {name!r}")
                    tail = block[-len(MARKER):]
                    digest.update(block)
            if name in approved:
                fields = ("export_sha256",) if exported else ("source_sha256", "export_sha256")
                if digest.hexdigest() not in {approved[name][field] for field in fields}:
                    raise BoundaryError(f"unreviewed OpenTest content: {name!r}")
    # Missing baseline files would silently break public V2 functionality.
    for name in approved:
        if not (root / name).is_file():
            raise BoundaryError(f"approved OpenTest file missing: {name!r}")
    print(f"Publication boundary: verified {len(approved)} approved OpenTest files")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("archive", "verify", "distribution"))
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        if args.operation == "archive":
            if args.output is None:
                raise BoundaryError("archive requires --output")
            filtered_archive(args.root.resolve(), args.output)
        else:
            check_tree(args.root.resolve(), exported=args.operation == "verify")
    except (BoundaryError, OSError, subprocess.CalledProcessError, tarfile.TarError, UnicodeError) as exc:
        # Do not print file contents, environment values, or Git stderr.
        message = str(exc) if isinstance(exc, BoundaryError) else type(exc).__name__
        print(f"ERROR: publication boundary: {message}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
