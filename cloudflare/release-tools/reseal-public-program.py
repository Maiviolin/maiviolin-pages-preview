"""Align a verified regional rendering with an immutable matching official release."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from visitor_contract import visitor_contract

parser = argparse.ArgumentParser()
parser.add_argument("--site", type=Path, required=True)
parser.add_argument("--documents", type=Path, required=True, help="Locally rendered privacy-reviewed documents")
parser.add_argument("--previous-manifest", type=Path, required=True, help="Manifest of audited, local release")
parser.add_argument("--work-dir", type=Path, required=True)
parser.add_argument("--output", type=Path, required=True)
parser.add_argument("--live-build-id", required=True)
parser.add_argument("--source-commit", required=True)
parser.add_argument("--deny", action="append", default=[])
args = parser.parse_args()
live_id = args.live_build_id
if not re.fullmatch(r"[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}", live_id):
    raise ValueError("Invalid expected public build ID")
if not re.fullmatch(r"[a-f\d]{40}", args.source_commit):
    raise ValueError("Invalid official source SHA")

def read_manifest(path):
    text = path.read_text()
    prefix = "export const programRelease = "
    if not text.startswith(prefix) or not text.endswith(";\n"):
        raise ValueError("Unsupported release manifest")
    return json.loads(text[len(prefix):-2])

manifest = read_manifest(args.previous_manifest)
client = args.site / "dist/client"
docs = json.loads((args.documents/"document-map.json").read_text())
def read_rsc(text, path):
    row, = (x for x in text.splitlines() if x.startswith("0:{"))
    model = json.loads(row[2:])
    page = path[:-4] or "/"
    meta = model["__artifactCompatibility"]
    if model["__route"] != "route:"+page or meta["schemaVersion"] != 1:
        raise ValueError("Unexpected RSC route "+path)
    return meta["deploymentVersion"]

# The direct publication endpoint bypasses regional HTML redirects and marks
# genuine public-origin responses. No cookies or identity data are sent.
prefix = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site/_regional/published"
def read_live(path, expected_type, byte_range=None):
    headers = {"Accept":expected_type, "Cache-Control":"no-cache"}
    if byte_range:
        start, end, size = byte_range
        headers["Range"] = f"bytes={start}-{end}"
    req = Request(prefix+path,headers=headers)
    for attempt in range(3):
        try:
            with urlopen(req,timeout=30) as reply:
                ctype = reply.headers.get_content_type()
                valid_type = (ctype in {"application/javascript","text/javascript"}) if expected_type == "text/javascript" else ctype == expected_type
                if byte_range and reply.headers.get("Content-Range") != f"bytes {start}-{end}/{size}":
                    raise ValueError("Unexpected byte range for "+path)
                if reply.geturl() != prefix+path or reply.status != (206 if byte_range else 200) or reply.headers.get("X-Mai-Publication") != "live-v1" or not valid_type:
                    raise ValueError("Unverified public body for "+path)
                return reply.read()
        except HTTPError as error:
            if attempt == 2 or error.code not in (429, 502, 503, 504):
                raise
        except (TimeoutError, URLError):
            if attempt == 2:
                raise
        sleep(1 + attempt)


visitor_pages, visitor_media = visitor_contract()
listings = ["/.rsc","/concerts.rsc","/en/concerts.rsc","/de/concerts.rsc","/zh-hant/concerts.rsc",
            *(path + ".rsc" for path in visitor_pages)]
def verify_rsc(path):
    remote = read_live(path, "text/x-component").decode()
    local = (args.documents/docs[path]).read_text()
    if read_rsc(remote,path) != live_id or read_rsc(local,path) != manifest["renderBuildId"]:
        raise ValueError("Build ID mismatch for "+path)
    # These paths use request-time clocks and relative delays while sharing
    # public schemas and browser references. Comparing their asset sets ties
    # all four language clients to the same generated release.
    refs = lambda s: set(re.findall(r"/assets/[\w.$-]+\.(?:js|css)",s))
    if refs(remote) != refs(local):
        raise ValueError("Client resource references mismatch for "+path)
def verify_html(path):
    text = read_live(path, "text/html").decode()
    canonical = '<link rel="canonical" href="https://maiviolin.com' + path + '"'
    if canonical not in text or live_id not in text or "</html>" not in text:
        raise ValueError("Unverified live visitor HTML: "+path)
def verify_media(path):
    expected = (args.site/"public"/path.lstrip("/")).read_bytes()
    mime = {".webp":"image/webp", ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".png":"image/png", ".m4a":"audio/mp4"}[Path(path).suffix]
    if read_live(path,mime) != expected:
        raise ValueError("Official visitor media differs from reviewed bytes: "+path)
    if mime == "audio/mp4":
        if manifest["mediaDigests"].get(path) != hashlib.sha256(expected).hexdigest():
            raise ValueError("Audio digest mismatch: "+path)
        if read_live(path,mime,(32,63,len(expected))) != expected[32:64]:
            raise ValueError("Official audio seek differs from reviewed bytes: "+path)
def verify_asset(path):
    mime = "text/css" if path.endswith(".css") else "text/javascript"
    expected = (client/path.lstrip("/")).read_bytes()
    actual = read_live(path,mime)
    if actual != expected:
        raise ValueError("Official asset differs from reviewed bytes: "+path)
with ThreadPoolExecutor(max_workers=5) as pool:
    assets = [p for p in manifest["entries"] if p.startswith("/assets/") and p.endswith((".js",".css"))]
    results = [pool.submit(check,path) for check,paths in (
        (verify_rsc,listings), (verify_html,visitor_pages), (verify_media,visitor_media), (verify_asset,assets)
    ) for path in paths]
    for future in results:
        future.result()

if args.work_dir.exists() or args.output.exists():
    raise ValueError("Choose new output paths or use the previously verified result")
args.work_dir.parent.mkdir(parents=True,exist_ok=True)
args.output.parent.mkdir(parents=True,exist_ok=True)
work_stage = TemporaryDirectory(prefix=".rendered-",dir=args.work_dir.parent)
pack_stage = TemporaryDirectory(prefix=".release-",dir=args.output.parent)
staged_docs = Path(work_stage.name)/"docs"
staged_out = Path(pack_stage.name)/"pack"
old_id = manifest["renderBuildId"].encode()
new_id = live_id.encode()
staged_docs.mkdir()
for path, rel in docs.items():
    data = (args.documents/rel).read_bytes()
    if rel.endswith((".html",".rsc")):
        if data.count(old_id) != 1:
            raise ValueError("Expected a single deployment UUID in "+path)
        data = data.replace(old_id,new_id)
        if rel.endswith(".rsc") and read_rsc(data.decode(),path) != live_id:
            raise ValueError("Reseal verification failed "+path)
    dest = staged_docs/rel
    dest.parent.mkdir(exist_ok=True,parents=True)
    dest.write_bytes(data)
(staged_docs/"document-map.json").write_text(json.dumps(docs,separators=(",",":")))
denied = list(dict.fromkeys([*manifest["denied"],*args.deny]))
pack = [sys.executable,str(Path(__file__).with_name("pack-public-program.py")),
        "--site",str(args.site),"--documents",str(staged_docs),"--output",str(staged_out),
        "--source-commit",args.source_commit,"--live-build-id",live_id]
for path in denied:
    pack.extend(["--deny",path])
subprocess.run(pack,check=True)
output = read_manifest(staged_out/"program-release.mjs")
if output["buildId"] != live_id or output["renderBuildId"] != live_id or set(output["entries"])!=set(manifest["entries"]):
    raise ValueError("Resealed manifest has unexpected identity or route set")
if output["mediaDigests"] != manifest["mediaDigests"]:
    raise ValueError("Resealed audio digest differs from live verified audio")
for path, entry in output["entries"].items():
    if path in docs or path == "/index.rsc":
        continue
    def resource(m, base):
        i, offset, length = m["entries"][path][:3]
        with (base/m["packs"][i].lstrip("/")).open("rb") as f:
            f.seek(offset)
            return hashlib.sha256(f.read(length)).digest()
    if resource(manifest,args.previous_manifest.parent) != resource(output,staged_out):
        raise ValueError("Unexpected change to an asset: "+path)
staged_docs.rename(args.work_dir)
staged_out.rename(args.output)
work_stage.cleanup()
pack_stage.cleanup()
print("Verified live build ID on",len(listings),"live RSCs and exact bytes for",len(assets),"official assets.")
print("Verified",len(visitor_pages),"live visitor canonicals and",len(visitor_media),"public media files and audio seeking.")
print("Resealed",len(docs),"documents; all static representations retain exactly the reviewed bytes.")
