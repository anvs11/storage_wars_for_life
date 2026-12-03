"""Package a freshly built Yandex distribution from the repository root."""
import argparse
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

DIST = Path("dist")
OUTPUT = Path("release/Storage_Wars_for_Life_Yandex.zip")
LIMIT = 100_000_000


def main(dist=DIST, output=OUTPUT):
    entries = sorted(dist.rglob("*"))
    if dist.is_symlink() or any(p.is_symlink() for p in entries):
        raise SystemExit("Symlinks are not allowed in dist")
    files = [p for p in entries if p.is_file()]
    names = [p.relative_to(dist).as_posix() for p in files]
    if [name for name in names if name.lower().endswith(".html")] != ["index.html"]:
        raise SystemExit("Run build:yandex first. Expected only a root index.html")
    if any(not re.fullmatch(r"[a-zA-Z0-9._/-]+", name) for name in names):
        raise SystemExit("Invalid characters in a release path")
    expanded = sum(p.stat().st_size for p in files)
    if expanded > LIMIT:
        raise SystemExit(f"Expanded build exceeds {LIMIT} bytes")
    output.parent.mkdir(exist_ok=True)
    temporary = output.with_suffix(".tmp")
    try:
        with ZipFile(temporary, "w", ZIP_DEFLATED, compresslevel=6) as archive:
            for path, name in zip(files, names):
                archive.write(path, name)
        with ZipFile(temporary) as archive:
            if archive.testzip() is not None or archive.namelist() != names:
                raise SystemExit("Release ZIP failed verification")
        size = temporary.stat().st_size
        if size > LIMIT:
            raise SystemExit(f"Release ZIP exceeds {LIMIT} bytes")
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"{output} ({len(files)} files, {expanded} bytes expanded, {size} bytes compressed)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, default=DIST)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    main(args.dist, args.output)
