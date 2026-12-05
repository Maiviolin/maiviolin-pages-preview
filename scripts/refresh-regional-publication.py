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
MAX_URLS = 5000
SITEMAP = "{http://www.sitemaps.org/schemas/sitemap/0.9}"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read(path, build=None):
    headers = {"Accept-Encoding": "identity", "User-Agent": "MaiSuzuki-PublicationRefresh/1.0"}
    if build:
        headers.update({"X-Mai-Refresh": "1", "X-Mai-Expected-Build": build})
    request = Request(PREVIEW + path, headers=headers, method="GET")
    for attempt in range(3):
        try:
            with build_opener(NoRedirect()).open(request, timeout=25) as reply:
                if reply.status != 200:
                    raise RuntimeError(f"{path}: HTTP {reply.status}")
                if build and (reply.headers.get("X-Mai-Build") != build
                              or reply.headers.get("X-Mai-Refresh") not in {"stored", "verified"}):
                    raise RuntimeError(f"{path}: the Worker did not confirm this publication")
                content = reply.read(MAX_BYTES + 1)
                if len(content) > MAX_BYTES:
                    raise RuntimeError(f"{path}: resource exceeds the preview limit")
                return content.decode("utf-8"), reply.headers.get_content_type().lower()
        except HTTPError as error:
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
        if path in LANDING or DETAIL.fullmatch(path):
            paths.add(path)
    if not LANDING.issubset(paths) or len(paths) > MAX_URLS:
        raise RuntimeError("Official sitemap has unexpected scope")
    return paths


def discovery(build):
    xml, mime = read("/sitemap.xml", build)
    if mime not in {"text/xml", "application/xml"}:
        raise RuntimeError("Expected XML for the official sitemap")
    paths = sitemap_paths(xml)
    digest = sha256("\n".join(sorted(paths)).encode()).hexdigest()
    return paths, digest


def assets_in_document(body):
    return set(DOCUMENT_ASSET.findall(body))


def imports(path, body):
    if path.endswith(".css"):
        return {"/assets/" + name for name in CSS_IMPORT.findall(body)}
    imported = set()
    for match in JS_IMPORT.finditer(body):
        # The Vinext browser entry also holds a lazy registry for every page.
        # Currently rendered components have explicit modulepreloads in HTML.
        # Do not traverse unrelated admin/test components in that global registry.
        literal = match.group(0)
        if re.match(r"/assets/index-[\w-]+\.js$", path) and re.match(r"import\s*\(", literal):
            continue
        imported.add("/assets/" + match[1])
    return imported


def refresh(path, build):
    body, mime = read(path, build)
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


def warm(build, expected_index, generation, full):
    pages, index = discovery(build)
    if expected_index != index:
        raise RuntimeError("The official sitemap changed while preparing the refresh")
    documents = route_pairs(pages if full else LANDING) + ["/news-feed.xml"]
    with ThreadPoolExecutor(max_workers=4) as pool:
        assets = set()
        for references in pool.map(lambda path: refresh(path, build), documents):
            assets.update(references)
        if not assets:
            raise RuntimeError("Public pages did not reference any browser assets")
        if full:
            seen = set()
            while assets - seen:
                batch = sorted(assets - seen)
                if len(assets) > 250:
                    raise RuntimeError("Unexpected browser dependency count")
                seen.update(batch)
                for references in pool.map(lambda path: refresh(path, build), batch):
                    assets.update(references)
    final_build, _, final_generation = live_status()
    if (final_build, final_generation) != (build, generation) or (full and discovery(build)[1] != index):
        raise RuntimeError("The official publication changed during the refresh")
    if full:
        Path(".regional-refresh-complete").write_text(f"{build}\n{generation}\n{index}\n", encoding="utf-8")
    print(f"Verified {len(documents) + 1} documents for build {build}" +
          (f" and {len(assets)} browser resources." if full else "."))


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
             os.environ["MAI_FULL_REFRESH"].lower() == "true")


if __name__ == "__main__":
    main()
