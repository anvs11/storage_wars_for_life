"""Stage the VK/OK static build and write a deployment manifest outside the web root."""

import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path


def main():
    build = Path("dist-vk")
    files = sorted(path for path in build.rglob("*") if path.is_file())
    if not (build / "index.html").is_file():
        raise SystemExit("Run npm run build:vk first.")
    if build.is_symlink() or any(path.is_symlink() for path in build.rglob("*")):
        raise SystemExit("VK deployment cannot contain symlinks.")
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    output = Path("release/vk") / revision[:12]
    if output.exists():
        raise SystemExit(f"{output} already exists. Keep the old deployment for rollback.")
    manifest = {}
    script_chunks = []
    for path in files:
        relative = path.relative_to(build).as_posix()
        if not re.fullmatch(r"(index\.html|assets/[a-zA-Z0-9_.-]+)", relative):
            raise SystemExit(f"Unexpected build path: {relative}")
        data = path.read_bytes()
        manifest[relative] = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        if path.suffix == ".js":
            script_chunks.append(data)
    javascript = b"".join(script_chunks)
    if b"VKWebAppInit" not in javascript or b"/sdk.js" in javascript:
        raise SystemExit("VK SDK isolation check failed.")
    shutil.copytree(build, output / "site")
    size = sum(entry["bytes"] for entry in manifest.values())
    (output / "manifest.json").write_text(json.dumps({
        "commit": revision, "bytes": size, "files": manifest,
    }, indent=2) + "\n", encoding="utf-8")
    print(f"{output} ({len(manifest)} files, {size} bytes)")


if __name__ == "__main__":
    main()
