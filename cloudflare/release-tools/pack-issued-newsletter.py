"""Extend a verified regional release with the exact images in published mailing issues."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
from shutil import copyfile
from tempfile import TemporaryDirectory
from time import sleep
from urllib.request import HTTPRedirectHandler, Request, build_opener

ORIGIN = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site/_regional/published"
PHOTO = re.compile(r"/assets/newsletter/\d{4}/(?:0[1-9]|1[0-2])/[a-z0-9][a-z0-9-]{0,47}-([a-f0-9]{64})\.(jpg|png|webp)")
MIME = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}
MAX_BYTES = 8 * 1024 * 1024
DECLARATION = "export const programRelease = "


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read_photo(path, reference):
    match = PHOTO.fullmatch(path)
    if not match:
        raise ValueError("Unapproved photo path: " + path)
    digest, extension = match.groups()
    request = Request(ORIGIN + path, headers={"Accept-Encoding": "identity", "Cache-Control": "no-cache",
                                             "User-Agent": "MaiSuzuki-RegionalRelease/1.0"})
    for attempt in range(3):
        try:
            with build_opener(NoRedirect()).open(request, timeout=25) as reply:
                if (reply.status != 200 or reply.headers.get("X-Mai-Publication") != "live-v1" or
                        reply.headers.get_content_type() != MIME[extension]):
                    raise ValueError("Unverified newsletter publication: " + path)
                data = reply.read(MAX_BYTES + 1)
                metadata = {"etag": reply.headers.get("ETag"), "lastModified": reply.headers.get("Last-Modified"),
                            "disposition": reply.headers.get("Content-Disposition")}
            break
        except OSError:
            if attempt == 2:
                raise
            sleep(attempt + 1)
    if not 0 < len(data) <= MAX_BYTES or sha256(data).hexdigest() != digest:
        raise ValueError("Image length or SHA-256 mismatch: " + path)
    if not re.fullmatch(r'"[^"]+"', metadata["etag"] or "") or not metadata["lastModified"] or not metadata["disposition"]:
        raise ValueError("Missing public newsletter metadata: " + path)
    if reference and (reference / Path(path).name).read_bytes() != data:
        raise ValueError("Bytes differ from the independently reviewed image: " + path)
    return path, data, MIME[extension], metadata


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-dir", required=True, type=Path, help="Verified publication with its matching manifest")
    parser.add_argument("--output", required=True, type=Path, help="New directory")
    parser.add_argument("--verified-bodies", type=Path, help="Optionally compare each published object to a reviewed file")
    args = parser.parse_args()
    if args.output.exists():
        raise ValueError("Use a new output directory")
    paths = Path(__file__).with_name("issued-newsletter-paths.txt").read_text().splitlines()
    if not paths or len(set(paths)) != len(paths):
        raise ValueError("Issuance list is empty or contains duplicates")
    source = (args.base_dir / "program-release.mjs").read_text()
    if not source.startswith(DECLARATION) or not source.endswith(";\n"):
        raise ValueError("Invalid regional release manifest")
    manifest = json.loads(source[len(DECLARATION):-2])
    if "newsletterPhotos" in manifest or set(paths) & set(manifest["entries"]):
        raise ValueError("Build from a clean public-page pack before adding the issued images")
    with ThreadPoolExecutor(max_workers=5) as pool:
        photos = list(pool.map(lambda path: read_photo(path, args.verified_bodies), sorted(paths)))
    with TemporaryDirectory(dir=args.output.parent) as temp:
        stage = Path(temp) / "release"
        stage.mkdir()
        for index, pack in enumerate(manifest["packs"]):
            if pack != f"/mai-pub-{index:03d}.bin":
                raise ValueError("Unexpected base pack name")
            copyfile(args.base_dir / pack[1:], stage / pack[1:])
        manifest["newsletterPhotos"] = {}
        block = bytearray()

        def flush():
            if block:
                pack = f"/mai-pub-{len(manifest['packs']):03d}.bin"
                (stage / pack[1:]).write_bytes(block)
                manifest["packs"].append(pack)
                block.clear()

        for path, data, mime, metadata in photos:
            if len(block) + len(data) > 4 * 1024 * 1024:
                flush()
            manifest["entries"][path] = [len(manifest["packs"]), len(block), len(data),
                                         manifest["types"].index(mime), 0, len(data)]
            block.extend(data)
            manifest["newsletterPhotos"][path] = metadata
        flush()
        (stage / "program-release.mjs").write_text(DECLARATION + json.dumps(manifest, ensure_ascii=False, separators=(",", ":")) + ";\n")
        stage.rename(args.output)
    print(f"Verified {len(photos)} issued photographs, {sum(len(data) for _,data,_,_ in photos)} bytes; {len(manifest['packs'])} packs total.")


if __name__ == "__main__":
    main()
