"""Pack approved public pages and their rendering assets for a regional release."""
import argparse
import gzip
import hashlib
import html
import json
import re
from collections import defaultdict
from pathlib import Path
from visitor_contract import visitor_contract

parser = argparse.ArgumentParser()
parser.add_argument("--site", type=Path, required=True, help="Built and privacy-reviewed source tree")
parser.add_argument("--documents", type=Path, required=True, help="Output of render-public-program.mjs")
parser.add_argument("--output", type=Path, required=True, help="Empty or new output directory")
parser.add_argument("--source-commit", required=True)
parser.add_argument("--live-build-id", required=True)
parser.add_argument("--deny", action="append", default=[], help="Unsafe superseded client asset path")
parser.add_argument("--document-pack-kib", type=int, default=4096,
                    help="Maximum target size of a document pack (default 4096 KiB)")
args = parser.parse_args()
build = args.site / "dist/client"
docs = args.documents
out = args.output
names = ["text/html; charset=utf-8", "text/x-component; charset=utf-8", "application/xml; charset=utf-8",
         "text/javascript; charset=utf-8", "text/css; charset=utf-8", "image/jpeg", "image/webp",
         "image/png", "image/avif", "application/pdf", "image/svg+xml", "audio/mp4"]
content_types = {".html":0, ".rsc":1, ".xml":2, ".js":3, ".css":4,
                 ".jpg":5, ".jpeg":5, ".webp":6, ".png":7, ".avif":8, ".pdf":9, ".svg":10, ".m4a":11}
if not re.fullmatch(r"[a-f\d]{40}", args.source_commit):
    raise ValueError("Invalid source commit")
if not re.fullmatch(r"[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}", args.live_build_id):
    raise ValueError("Invalid live build ID")
pack_dir = out
pack_dir.mkdir(exist_ok=True,parents=True)
if list(pack_dir.iterdir()):
    raise ValueError("Use a new output directory to avoid mixing releases")

mapping = json.loads((docs/"document-map.json").read_text())
visitor_pages, visitor_media = visitor_contract()
required = set(visitor_pages) | {path + ".rsc" for path in visitor_pages}
if missing := required - mapping.keys():
    raise ValueError("Missing visitor documents: " + ", ".join(sorted(missing)))
groups = defaultdict(dict)
combined = []
build_ids = set()
for url, path in mapping.items():
    if url not in required and not re.fullmatch(r"(?:/(?:en|de|zh-hant))?(?:/concerts(?:/[a-z\d-]+)?)?(?:\.rsc)?|/|/\.rsc|/(?:news-feed|sitemap)\.xml", url):
        raise ValueError("Unapproved public route: "+url)
    source = docs / path
    body = source.read_text()
    if url.endswith(".rsc"):
        row, = (x for x in body.splitlines() if x.startswith("0:{"))
        build_ids.add(json.loads(row[2:])["__artifactCompatibility"]["deploymentVersion"])
    loc = re.match(r"^/(en|de|zh-hant)(?=/|\.|$)",url)
    group = "xml" if url.endswith(".xml") else loc[1] if loc else "ja"
    groups[group][url] = source
    combined.append(html.unescape(body))
if len(build_ids) != 1:
    raise ValueError("Multiple fallback build IDs")
corpus = "\n".join(combined)
manifest = json.loads((build/".vite/manifest.json").read_text())
by_file = {"/"+value["file"]: name for name, value in manifest.items()}
direct = set(re.findall(r"/assets/[\w.$-]+\.(?:js|css)", corpus))
roots = [by_file[path] for path in direct if path.endswith(".js")]
roots.append("node_modules/vinext/dist/shims/router.js")
visited = set()
while roots:
    name = roots.pop()
    if name in visited:
        continue
    visited.add(name)
    item = manifest[name]
    direct.update("/"+file for file in [item["file"], *item.get("css",[])])
    # The browser entry contains a client-reference dictionary for the full site.
    # Follow only static imports. Actual public RSC/HTML directly identify the
    # client components and router required on these routes.
    roots.extend(item.get("imports",[]))
for url in direct:
    if not re.fullmatch(r"/assets/[\w$.-]+\.(?:js|css)",url):
        raise ValueError("Invalid browser asset: "+url)
    groups["browser"][url] = build/url.lstrip("/")
# Search only rendered public documents and stylesheet for exact static file paths.
# Include JPG originals linked from public concert detail pages for zoom/download.
corpus += "\n" + "\n".join(path.read_text() for path in groups["browser"].values() if path.suffix == ".css")
public = args.site/"public"
for prefix in ["concerts","images"]:
    for file in sorted((public/prefix).rglob("*")):
        if not file.is_file() or file.suffix.lower() not in content_types:
            continue
        path = "/" + file.relative_to(public).as_posix()
        if path in corpus:
            groups["media"][path] = file
for path in visitor_media:
    file = public/path.lstrip("/")
    if not file.is_file() or path not in corpus:
        raise ValueError("Missing referenced visitor media: "+path)
    groups["media"][path] = file
favicon = public / "favicon.svg"
if favicon.is_file() and "/favicon.svg" in corpus:
    groups["media"]["/favicon.svg"] = favicon

entries = {}
media_digests = {}
packs = []
if not (32 <= args.document_pack_kib <= 4096):
    raise ValueError("Document pack size must be between 32 and 4096 KiB")
for group in ["ja","en","zh-hant","de","xml","browser","media"]:
    limits = (4096 if group == "media" else args.document_pack_kib) * 1024
    contents = bytearray()
    def flush():
        if contents:
            path = "/mai-pub-"+str(len(packs)).zfill(3)+".bin"
            (out/path.lstrip("/")).write_bytes(contents)
            packs.append(path)
            contents.clear()
    for url, file in sorted(groups[group].items()):
        data = file.read_bytes()
        ctype = content_types[file.suffix.lower()]
        if file.suffix.lower() == ".m4a" and url in visitor_media:
            media_digests[url] = hashlib.sha256(data).hexdigest()
        is_gzip = int(ctype in (0, 1, 2, 3, 4, 10))
        stored = gzip.compress(data,compresslevel=6,mtime=0) if is_gzip else data
        if len(stored) >= 25_000_000:
            raise ValueError("Oversized asset: "+url)
        if len(contents) + len(stored) > limits:
            flush()
        if url in entries or url in args.deny:
            raise ValueError("Duplicate or denied asset: "+url)
        entries[url] = [len(packs),len(contents),len(stored),ctype,is_gzip,len(data)]
        contents.extend(stored)
    flush()
entries["/index.rsc"] = entries["/.rsc"]
release = {"buildId":args.live_build_id,"renderBuildId":build_ids.pop(),"commit":args.source_commit,
           "packs":packs,"types":names,"entries":entries,"denied":args.deny,"mediaDigests":media_digests}
(out/"program-release.mjs").write_text("export const programRelease = "+json.dumps(release,ensure_ascii=False,separators=(",",":"))+";\n")
print("Groups:",{key:len(value) for key,value in groups.items()})
print("Pack count:",len(packs),"max size:",max((out/p.lstrip("/")).stat().st_size for p in packs),
      "total:",sum((out/p.lstrip("/")).stat().st_size for p in packs))
