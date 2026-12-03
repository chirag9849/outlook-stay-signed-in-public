"""Build the release zip from a PUBLIC copy of this repo.

    python tools/publish_public.py --out <empty dir>
    python tools/build_release_zip.py <that dir> [--dest <folder>]

Makes outlook-stay-signed-in-extension-v<release>.zip with the extension folder, LICENSE and
README.md. Text files get LF line endings, whatever the checkout used. The release number is the
newest "## vX.Y.Z" heading in CHANGELOG.md. Always build from the public copy (--out), never from
the private repo: the private LICENSE is not the public one.
"""
import argparse
import os
import re
import sys
import zipfile

TEXT = {".js", ".json", ".html", ".css", ".md", ".txt", ""}
TOP_FILES = ("LICENSE", "README.md")
# A fixed time inside the zip, so the same files give the same zip.
STAMP = (2026, 1, 1, 0, 0, 0)


def release_version(src):
    with open(os.path.join(src, "CHANGELOG.md"), encoding="utf-8") as f:
        m = re.search(r"^## (v\d+\.\d+\.\d+)\b", f.read(), re.M)
    if not m:
        raise SystemExit("STOP: no '## vX.Y.Z' heading in CHANGELOG.md")
    return m.group(1)


def files_to_pack(src):
    out = [name for name in TOP_FILES]
    ext = os.path.join(src, "extension")
    for root, dirs, names in os.walk(ext):
        dirs.sort()
        for name in sorted(names):
            full = os.path.join(root, name)
            out.append(os.path.relpath(full, src).replace(os.sep, "/"))
    for rel in out:
        if not os.path.isfile(os.path.join(src, rel)):
            raise SystemExit("STOP: missing %s in %s" % (rel, src))
    return out


def data_for(src, rel):
    with open(os.path.join(src, rel), "rb") as f:
        data = f.read()
    if os.path.splitext(rel)[1].lower() in TEXT:
        data = data.replace(b"\r\n", b"\n")
    return data


def build(src, dest):
    src = os.path.abspath(src)
    if os.path.exists(os.path.join(src, ".publiccheck")):
        raise SystemExit("STOP: %s is the private repo. Build from the --out public copy." % src)
    version = release_version(src)
    os.makedirs(dest, exist_ok=True)
    path = os.path.join(dest, "outlook-stay-signed-in-extension-%s.zip" % version)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        for rel in files_to_pack(src):
            info = zipfile.ZipInfo(rel, STAMP)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, data_for(src, rel))
    return path


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("src", help="the public copy made by publish_public.py --out")
    ap.add_argument("--dest", default=".", help="where to write the zip (default: here)")
    args = ap.parse_args(argv)
    print(build(args.src, args.dest))


if __name__ == "__main__":
    sys.exit(main())
