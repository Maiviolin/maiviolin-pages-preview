"""Build the regional trial from published visitor pages and their public assets."""

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
import re
from shutil import copyfile
import subprocess
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen


HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parent / "public"
OUT = HERE / "generated"
ORIGIN = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site"
PREFIX = "/_regional/published"
CLIENT_FILE = re.compile(r'(?:["\'/\\\\])(?:assets/)?([\w$.-]+-[\w-]{7,}\.(?:js|css))(?=["\'\\\\?#])')
STATIC_IMPORT = re.compile(r"""\b(?:from|import)\s*["'](?:\./|/assets/)([\w$.-]+-[\w-]{7,}\.js)["']""")
MEDIA_FILE = re.compile(r'(?<![\w.])/(?:images|concerts)/(?:[\w.-]+/)*[\w.-]+\.(?:jpe?g|png|webp|avif)\b', re.I)


def download(route, *, rsc=False):
    headers = {"User-Agent": "Mozilla/5.0", "Accept-Encoding": "identity"}
    if rsc:
        headers.update({"Accept": "text/x-component", "RSC": "1"})
    url = ORIGIN + route
    for attempt in range(3):
        try:
            with urlopen(Request(url, headers=headers), timeout=25) as response:
                if response.status != 200 or response.geturl() != url:
                    raise ValueError("Unexpected redirect or status at " + route)
                return response.read(), response.headers.get_content_type()
        except HTTPError as error:
            if error.code < 500 or attempt == 2:
                raise ValueError(f"HTTP {error.code} at {route}") from error
        except OSError:
            if attempt == 2:
                raise


def write(path, data):
    dest = OUT / path.lstrip("/")
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)


def references(data, *, media=True):
    content = data.decode("utf-8")
    assets = {"/assets/" + name for name in CLIENT_FILE.findall(content)}
    if media:
        assets.update(MEDIA_FILE.findall(content))
    return assets


def page(spec):
    path, section, rsc = spec
    if section in ("", "/concerts"):
        route = PREFIX + (("/.rsc" if path == "/" else path + ".rsc") if rsc else path)
    else:
        route = path + (".rsc" if rsc else "")
    data, mime = download(route, rsc=rsc)
    if rsc:
        if mime != "text/x-component":
            raise ValueError("Invalid component at " + route)
        target = (path if path != "/" else "/index") + ".rsc"
    else:
        if mime != "text/html" or b"<title" not in data or b"</main>" not in data or b"MAI SUZUKI" not in data.upper():
            raise ValueError("Invalid public page at " + route)
        if section in ("/contact", "/booking") and not all(field in data for field in [b"<form", b'name="email"']):
            raise ValueError("Missing form at " + route)
        target = path.rstrip("/") + "/index.html"
    write(target, data)
    return references(data)


def asset(path):
    if ".." in path:
        raise ValueError("Unexpected asset path")
    local = PUBLIC / path.lstrip("/")
    is_script = path.startswith("/assets/")
    if not is_script and local.is_file():
        data = local.read_bytes()
    else:
        data, mime = download(path)
        if is_script and mime not in ("text/css", "text/javascript", "application/javascript"):
            raise ValueError("Invalid browser asset at " + path)
        if not is_script and not mime.startswith("image/"):
            raise ValueError("Invalid picture at " + path)
    write(path, data)
    if path.endswith(".js"):
        # The browser entry also lists lazy bundles for unrelated pages. Only
        # include modules used by a selected public page and their static imports.
        return {"/assets/" + name for name in STATIC_IMPORT.findall(data.decode("utf-8"))}
    return references(data) if path.endswith(".css") else set()


def main():
    specs = [(lang + section or "/", section, rsc)
             for lang in ("", "/en", "/de", "/zh-hant")
             for section in ("", "/biography", "/concerts", "/contact", "/booking")
             for rsc in (False, True)]
    with ThreadPoolExecutor(max_workers=8) as pool:
        pending = set().union(*pool.map(page, specs))
        done = set()
        while pending:
            if len(done) + len(pending) > 1200:
                raise ValueError("Unexpected number of linked resources")
            done.update(pending)
            pending = set().union(*pool.map(asset, sorted(pending))) - done

    for photo in (PUBLIC / "assets/newsletter").rglob("*"):
        if not photo.is_file():
            continue
        digest = sha256(photo.read_bytes()).hexdigest()
        if not photo.stem.endswith("-" + digest):
            raise ValueError("Newsletter image checksum mismatch")
        destination = OUT / photo.relative_to(PUBLIC)
        destination.parent.mkdir(parents=True, exist_ok=True)
        copyfile(photo, destination)
    print(f"Prepared {len(specs) // 2} public pages in four languages and {len(done)} linked assets.")


def copy_publication(directory, destination):
    expected = (HERE / "program-release.mjs").read_text(encoding="utf-8")
    source_manifest = directory / "program-release.mjs"
    if not source_manifest.is_file() or source_manifest.read_text(encoding="utf-8") != expected:
        raise ValueError("The publication directory must contain the matching generated program-release.mjs")
    manifest = json.loads(expected.removeprefix("export const programRelease = ").strip().removesuffix(";"))
    packs = []
    for path in manifest["packs"]:
        if not re.fullmatch(r"/mai-pub-[0-9]+\.bin", path):
            raise ValueError("Unexpected public pack name")
        source = directory / path.lstrip("/")
        packs.append(source.stat().st_size)
        copyfile(source, destination / source.name)
    for pack, offset, length, *_ in manifest["entries"].values():
        if pack < 0 or pack >= len(packs) or offset < 0 or length <= 0 or offset + length > packs[pack]:
            raise ValueError("Invalid published representation size")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pages", action="store_true", help="Bundle the regional Pages receiver and public read routing.")
    parser.add_argument("--publication-dir", type=Path, default=HERE/"release-packs",
                        help="Directory built by release-tools/pack-public-program.py")
    args = parser.parse_args()
    pages = args.pages
    destination = HERE / "generated-pages" if pages else OUT
    with TemporaryDirectory(prefix=".regional-build-", dir=HERE) as stage:
        OUT = Path(stage) / "new"
        if pages:
            OUT.mkdir()
            copy_publication(args.publication_dir, OUT)
            # Route every request through the receiver, including read-only pages and media.
            (OUT / "_routes.json").write_text('{"version":1,"include":["/*"],"exclude":[]}\n', encoding="utf-8")
            # A top-level 404 prevents Pages from serving the home page for missing assets.
            (OUT / "404.html").write_text("<!doctype html><title>404</title>", encoding="utf-8")
            subprocess.run([
                "npx", "--yes", "esbuild@0.28.2", str(HERE / "pages.mjs"),
                "--bundle", "--format=esm", "--log-level=warning", "--outfile=" + str(OUT / "_worker.js"),
            ], check=True)
        else:
            main()
        previous = Path(stage) / "previous"
        if destination.exists():
            destination.rename(previous)
        try:
            OUT.rename(destination)
        except OSError:
            if previous.exists():
                previous.rename(destination)
            raise
