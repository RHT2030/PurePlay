#!/usr/bin/env python3
"""Reproducible release packager for PurePlay Chrome/Edge/Brave extension."""

import json
import os
import sys
import zipfile


def package_extension(repo_root: str, out_path: str | None = None) -> str:
    manifest_path = os.path.join(repo_root, "manifest.json")
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    version = manifest["version"]
    if out_path is None:
        dist_dir = os.path.join(repo_root, "dist")
        os.makedirs(dist_dir, exist_ok=True)
        out_path = os.path.join(dist_dir, f"PurePlay-v{version}.zip")
    else:
        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)

    include_roots = {"manifest.json", "LICENSE", "README.md", "icons", "popup", "rules", "src"}

    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for root, dirs, files in os.walk(repo_root):
            rel_root = os.path.relpath(root, repo_root)
            if rel_root == ".":
                dirs[:] = [d for d in sorted(dirs) if d in include_roots]
                target_files = [fn for fn in sorted(files) if fn in include_roots]
            else:
                dirs.sort()
                target_files = sorted(files)
            for fname in target_files:
                full = os.path.join(root, fname)
                arc = os.path.relpath(full, repo_root).replace(os.sep, "/")
                zf.write(full, arc)

    with zipfile.ZipFile(out_path, "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            raise RuntimeError(f"Corrupt zip entry detected: {bad}")
        names = set(zf.namelist())
        for forbidden in ("_metadata", "tests", "docs", ".github", ".git", "scripts", "dist"):
            if any(n.startswith(f"{forbidden}/") or n == forbidden for n in names):
                raise RuntimeError(f"Forbidden path included in release archive: {forbidden}")

        needed = [
            manifest["background"]["service_worker"],
            manifest["action"]["default_popup"],
            *manifest["icons"].values(),
            *manifest["action"]["default_icon"].values(),
            *[r["path"] for r in manifest["declarative_net_request"]["rule_resources"]],
            *[p for cs in manifest["content_scripts"] for p in (cs.get("js", []) + cs.get("css", []))],
        ]
        for req in needed:
            if req not in names:
                raise RuntimeError(f"Missing manifest asset in archive: {req}")

    return out_path


if __name__ == "__main__":
    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    target = sys.argv[1] if len(sys.argv) > 1 else None
    result = package_extension(root_dir, target)
    size_kb = os.path.getsize(result) / 1024.0
    print(f"Packaged {result} ({size_kb:.1f} KB)")
