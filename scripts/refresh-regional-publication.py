"""Refresh the public Pages preview; the Worker fetches and validates the origin itself."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree


PREVIEW = "https://maiviolin-region-test.pages.dev"
STATUS = "/_regional/publication-status"
LOCALES = ("", "/en", "/de", "/zh-hant")
LANDING = {path for locale in LOCALES for path in (locale or "/", locale + "/concerts")}
NEWS = {locale + "/news" for locale in LOCALES}
VISITOR = {prefix + path for prefix in LOCALES
           for path in ("/biography", "/booking", "/contact", "/privacy", "/music-video", "/story",
                        "/teaching", "/discography", "/violinist")} | NEWS | {
    "/fan-club", "/fanclub-contact", "/fanclub-requests",
}
RECORDING = "/audio/archive/schumann-violin-sonata-1.m4a"
VISITOR_MEDIA = {
    "/images/mai-suzuki-portrait.jpg": "image/jpeg",
    "/images/story-performance-shoichi-yabuta.jpg": "image/jpeg",
    "/images/fan-club-yukiko-shibuya.jpg": "image/jpeg",
    "/images/mai-suzuki-profile-2024-720.webp": "image/webp",
    "/fan-club/bank-transfer.jpg": "image/jpeg",
    "/images/mai-suzuki-outdoor.jpg": "image/jpeg",
    "/images/story-europe-anna-futter.jpg": "image/jpeg",
    "/images/mai-suzuki-performing.jpg": "image/jpeg",
    "/images/story-grand-amati-yukiko-shibuya.jpg": "image/jpeg",
    "/images/archive/press/shizuoka-2016.jpg": "image/jpeg",
    "/images/archive/press/yamagata-2016.png": "image/png",
    "/images/archive/press/slobodna-dalmacija-2015.jpg": "image/jpeg",
    "/images/archive/press/klassika-2015.png": "image/png",
    **{f"/images/archive/gallery/{index:02}.jpg": "image/jpeg" for index in range(1, 10)},
    **{f"/images/video/{video}.jpg": "image/jpeg" for video in (
        "7288-1fVvvk", "SH9SAgHBpoc", "Kyis65UIrtU", "8ZVxCM4zEm8", "42iaoT8z680",
        "FJkUlSGY0jE", "sBaBhDqnSzw", "12uJb-MCzEE", "Nio4LNXfThI", "o8iFSi8_9oE",
    )},
    "/images/mai-suzuki-profile-2024-1200.webp": "image/webp",
    "/images/teaching-yukiko-shibuya.jpg": "image/jpeg",
    "/images/album-les-ailes.jpeg": "image/jpeg",
    "/images/album-mai-favorite.jpg": "image/jpeg",
    **{f"/images/archive/recordings/{album}.jpg": "image/jpeg" for album in (
        "tgs-live", "1894-visions", "kirin-classical-cover", "marteau-caprices", "in-a-different-way",
    )},
    RECORDING: "audio/mp4",
}
DETAIL = re.compile(r"/(?:(?:en|de|zh-hant)/)?concerts/[a-z0-9]+(?:-[a-z0-9]+)*")
ASSET_NAME = r"[\w$.-]+-[\w-]{7,}(?:\.[a-f0-9]{10})?\.(?:js|css)"
ASSET_PATH = re.compile(r"/assets/" + ASSET_NAME, re.ASCII)
DOCUMENT_ASSET = re.compile(r"(?<![\w/.-])(/assets/" + ASSET_NAME + r")(?=[\\\"'`?#)\s<])", re.ASCII)
JS_IMPORT = re.compile(
    r"(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)[\"'`](?:\./|/assets/)(" + ASSET_NAME + r")[\"'`]",
    re.ASCII,
)
CSS_IMPORT = re.compile(
    r"@import\s+(?:url\(\s*)?[\"']?(?:\./|/assets/)?(" + ASSET_NAME + r")(?=[\"')\s;])",
    re.ASCII,
)
BUILD = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
MAX_BYTES = 3 * 1024 * 1024
MAX_IMAGE_BYTES = 6 * 1024 * 1024
MAX_NEWSLETTER_BYTES = 10 * 1024 * 1024
MAX_AUDIO_BYTES = 20 * 1024 * 1024
MAX_URLS = 5000
SITEMAP = "{http://www.sitemaps.org/schemas/sitemap/0.9}"


def issued_newsletters():
    pattern = re.compile(r"/assets/newsletter/[0-9]{4}/(?:0[1-9]|1[0-2])/"
                         r"[a-z0-9][a-z0-9-]{0,47}-([0-9a-f]{64})\.(jpg|png|webp)")
    images = {}
    types = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}
    manifest = Path(__file__).with_name("issued-newsletter-images.txt")
    for path in manifest.read_text(encoding="utf-8").splitlines():
        match = pattern.fullmatch(path)
        if not match or path in images:
            raise ValueError(f"Invalid or duplicate issued newsletter path: {path}")
        images[path] = match[1], types[match[2]]
    return images


ISSUED_NEWSLETTERS = issued_newsletters()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read(path, build=None, method="GET"):
    headers = {"Accept-Encoding": "identity", "User-Agent": "MaiSuzuki-PublicationRefresh/1.0"}
    if build:
        headers.update({"X-Mai-Refresh": "1", "X-Mai-Expected-Build": build})
    request = Request(PREVIEW + path, headers=headers, method=method)
    for attempt in range(3):
        try:
            with build_opener(NoRedirect()).open(request, timeout=25) as reply:
                if reply.status != 200:
                    raise RuntimeError(f"{path}: HTTP {reply.status}")
                if build and (reply.headers.get("X-Mai-Build") != build
                              or reply.headers.get("X-Mai-Refresh") not in {"stored", "verified"}):
                    raise RuntimeError(f"{path}: the Worker did not confirm this publication")
                limit = MAX_IMAGE_BYTES if path in VISITOR_MEDIA else MAX_BYTES
                if path == RECORDING:
                    limit = MAX_AUDIO_BYTES
                elif path in ISSUED_NEWSLETTERS:
                    limit = MAX_NEWSLETTER_BYTES
                content = reply.read(limit + 1)
                if len(content) > limit:
                    raise RuntimeError(f"{path}: resource exceeds the preview limit")
                mime = reply.headers.get_content_type().lower()
                if path in VISITOR_MEDIA or path in ISSUED_NEWSLETTERS:
                    return content, mime
                return content.decode("utf-8"), mime
        except HTTPError as error:
            if (path in ISSUED_NEWSLETTERS and build and error.code in {404, 410}
                    and error.headers.get("X-Mai-Refresh") == "withdrawn"
                    and error.headers.get("X-Mai-Build") == build):
                error.close()
                return None, None
            if error.code not in {429, 500, 502, 503, 504} or attempt == 2:
                raise RuntimeError(f"{path}: HTTP {error.code}") from error
        except (TimeoutError, URLError) as error:
            if attempt == 2:
                raise RuntimeError(f"{path}: preview connection failed") from error
        time.sleep(2 ** attempt)


def live_status():
    body, mime = read(STATUS)
    if mime != "application/json":
        raise RuntimeError("Expected the Worker's JSON publication status")
    status = json.loads(body)
    build = status.get("build")
    if not isinstance(build, str) or not BUILD.fullmatch(build) or type(status.get("ready")) is not bool:
        raise RuntimeError("Preview returned an invalid build or readiness flag")
    generation = status.get("generation")
    if type(generation) is not int or generation <= 0:
        raise RuntimeError("Missing publication generation")
    return build, status["ready"], generation


def sitemap_paths(xml):
    root = ElementTree.fromstring(xml)
    if root.tag != SITEMAP + "urlset":
        raise RuntimeError("Missing official sitemap")
    paths = set()
    for element in root.findall(SITEMAP + "url/" + SITEMAP + "loc"):
        url = urlsplit(element.text or "")
        if (url.scheme, url.netloc) != ("https", "maiviolin.com") or url.query or url.fragment:
            raise RuntimeError("Unexpected URL in the official sitemap")
        path = url.path or "/"
        if path in LANDING or path in VISITOR or DETAIL.fullmatch(path):
            paths.add(path)
    if not LANDING.issubset(paths) or len(paths) > MAX_URLS:
        raise RuntimeError("Official sitemap has unexpected scope")
    return paths


def discovery(build):
    xml, mime = read("/sitemap.xml", build)
    if mime not in {"text/xml", "application/xml"}:
        raise RuntimeError("Expected XML for the official sitemap")
    paths = sitemap_paths(xml)
    digest = sha256("\n".join(sorted(paths | VISITOR_MEDIA.keys() | ISSUED_NEWSLETTERS.keys())).encode()).hexdigest()
    return paths, digest


def assets_in_document(body):
    return set(DOCUMENT_ASSET.findall(body)) | media_in_text(body)


def media_in_text(body):
    return {path for path in VISITOR_MEDIA if path in body}


def imports(path, body):
    if path.endswith(".css"):
        return {"/assets/" + name for name in CSS_IMPORT.findall(body)} | media_in_text(body)
    imported = media_in_text(body)
    for match in JS_IMPORT.finditer(body):
        # The Vinext browser entry also holds a lazy registry for every page.
        # Currently rendered components have explicit modulepreloads in HTML.
        # Do not traverse unrelated admin/test components in that global registry.
        literal = match.group(0)
        if re.match(r"/assets/index-[\w-]+\.js$", path) and re.match(r"import\s*\(", literal):
            continue
        imported.add("/assets/" + match[1])
    return imported


def refresh_newsletter(path, build, method):
    body, mime = read(path, build, method)
    if body is None:
        print(f"Official publication withdrew {path}")
        return False
    expected_digest, expected_type = ISSUED_NEWSLETTERS[path]
    if mime != expected_type or (method == "GET" and sha256(body).hexdigest() != expected_digest):
        raise RuntimeError(f"{path}: issued newsletter image type or digest changed")
    return True


def refresh(path, build):
    body, mime = read(path, build)
    if path in VISITOR_MEDIA:
        if mime != VISITOR_MEDIA[path] or not (
            (mime == "image/jpeg" and body.startswith(b"\xff\xd8\xff")) or
            (mime == "image/png" and body.startswith(b"\x89PNG\r\n\x1a\n")) or
            (mime == "image/webp" and body[:4] == b"RIFF" and body[8:12] == b"WEBP") or
            (mime == "audio/mp4" and len(body) >= 16 and body[4:8] == b"ftyp" and
             16 <= int.from_bytes(body[:4], "big") <= len(body))
        ):
            raise RuntimeError(f"{path}: expected a published {VISITOR_MEDIA[path]} file")
        return set()
    if path.endswith(".rsc"):
        allowed = {"text/x-component"}
    elif path.endswith(".xml"):
        allowed = {"application/rss+xml", "application/xml", "text/xml"}
    elif ASSET_PATH.fullmatch(path):
        allowed = {"text/css"} if path.endswith(".css") else {"application/javascript", "text/javascript"}
    else:
        allowed = {"text/html"}
    if mime not in allowed:
        raise RuntimeError(f"{path}: unexpected Content-Type {mime}")
    if ASSET_PATH.fullmatch(path):
        return imports(path, body)
    if path.endswith(".xml"):
        return set()
    return assets_in_document(body)


def route_pairs(pages):
    return sorted({component for page in pages for component in
                   (page, "/.rsc" if page == "/" else page + ".rsc")})


def warm(build, expected_index, generation, scope):
    pages, index = discovery(build)
    if expected_index != index:
        raise RuntimeError("The official sitemap changed while preparing the refresh")
    # Scheduled news announcements can become public between site deployments.
    targets = LANDING | (pages & NEWS)
    if scope == "visitors":
        targets = LANDING | (pages & VISITOR)
    elif scope == "all":
        targets = pages
    elif scope != "heartbeat":
        raise ValueError("Unknown publication refresh scope")
    documents = route_pairs(targets) + ["/news-feed.xml"]
    with ThreadPoolExecutor(max_workers=4) as pool:
        method = "HEAD" if scope == "heartbeat" else "GET"
        newsletter_count = sum(pool.map(lambda path: refresh_newsletter(path, build, method), ISSUED_NEWSLETTERS))
        assets = set()
        for references in pool.map(lambda path: refresh(path, build), documents):
            assets.update(references)
        if not assets:
            raise RuntimeError("Public pages did not reference any browser assets")
        if scope != "heartbeat":
            seen = set()
            while assets - seen:
                batch = sorted(assets - seen)
                if len(assets) > 250:
                    raise RuntimeError("Unexpected browser dependency count")
                seen.update(batch)
                for references in pool.map(lambda path: refresh(path, build), batch):
                    assets.update(references)
    final_build, _, final_generation = live_status()
    if (final_build, final_generation) != (build, generation) or (scope != "heartbeat" and discovery(build)[1] != index):
        raise RuntimeError("The official publication changed during the refresh")
    if scope != "heartbeat":
        Path(".regional-refresh-complete").write_text(f"{build}\n{generation}\n{index}\n", encoding="utf-8")
    summary = f"Verified {len(documents) + 1} documents for build {build}"
    if scope != "heartbeat":
        media_count = len(assets & VISITOR_MEDIA.keys())
        image_count = media_count - int(RECORDING in assets)
        summary += f", {len(assets) - media_count} browser files, {image_count} public images"
        if RECORDING in assets:
            summary += " and 1 audio recording"
    print(summary + ".")
    print(f"Issued newsletter images confirmed by {method}: {newsletter_count} available, "
          f"{len(ISSUED_NEWSLETTERS) - newsletter_count} withdrawn.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("status", "warm"))
    command = parser.parse_args().command
    if command == "status":
        build, ready, generation = live_status()
        _, index = discovery(build)
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            print(f"build={build}\ngeneration={generation}\nembedded={str(ready).lower()}\ndiscovery={index}", file=output)
    else:
        warm(os.environ["MAI_PUBLIC_BUILD"], os.environ["MAI_PUBLIC_INDEX"], int(os.environ["MAI_GENERATION"]),
             os.environ["MAI_REFRESH_SCOPE"])


if __name__ == "__main__":
    main()
