"""Stage the VK/OK static build and write a deployment manifest outside the web root."""

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import zipfile
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cloud-dev", action="store_true", help="Package the separate VK cloud QA build")
    args = parser.parse_args()
    build = Path("release/vk/cloud-dev-build" if args.cloud_dev else "dist-vk")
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
    cloud = b"swfl_save_v1" in javascript
    if cloud != args.cloud_dev:
        raise SystemExit("The build's VK cloud setting does not match the requested package.")
    shutil.copytree(build, output / "site")
    size = sum(entry["bytes"] for entry in manifest.values())
    (output / "manifest.json").write_text(json.dumps({
        "commit": revision, "bytes": size, "files": manifest,
    }, indent=2) + "\n", encoding="utf-8")
    print(f"{output} ({len(manifest)} files, {size} bytes)")
    if args.cloud_dev:
        archive = output / f"Storage_Wars_for_Life_VK_Cloud_DEV_{revision[:12]}.zip"
        with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED) as package:
            for relative in manifest:
                package.write(output / "site" / relative, relative)
        with zipfile.ZipFile(archive) as package:
            if set(package.namelist()) != set(manifest):
                raise SystemExit("Unexpected files in VK dev ZIP.")
            for relative, entry in manifest.items():
                if hashlib.sha256(package.read(relative)).hexdigest() != entry["sha256"]:
                    raise SystemExit(f"ZIP verification failed: {relative}")
        print(f"{archive.resolve()} ({archive.stat().st_size} bytes)")
        with archive.open("rb") as stream:
            print(f"SHA-256 {hashlib.file_digest(stream, 'sha256').hexdigest()}")


if __name__ == "__main__":
    main()
