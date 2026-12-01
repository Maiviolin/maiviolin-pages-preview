"""Audit the public website using anonymous GET requests. Produce only counts and hashes."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import sleep
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree
import hashlib
import re
from public_list import SITE, concert_row, digest

class SameSite(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, target):
        if (urlsplit(target).scheme,urlsplit(target).netloc) != ("https","maiviolin.com"):
            raise ValueError("Unexpected origin")
        return super().redirect_request(req,fp,code,msg,headers,target)

def get(path):
    for attempt in range(3):
        try:
            req=Request(SITE+path,headers={"Accept-Encoding":"identity","User-Agent":"MaiSuzuki-Pages-ReadOnly-Check/1.0"})
            with build_opener(SameSite()).open(req,timeout=25) as res:
                if res.status!=200 or "noindex" in res.headers.get("X-Robots-Tag","").lower():raise ValueError("Not an indexable public page")
                data=res.read(1_500_001)
                if len(data)>1_500_000:raise ValueError("Unexpected page size")
                return data
        except Exception:
            if attempt==2:raise
            sleep(2**attempt)

xml=ElementTree.fromstring(get("/sitemap.xml"))
paths=[]
for el in xml.findall('{*}url/{*}loc'):
    u=urlsplit(el.text)
    if (u.scheme,u.netloc)!=("https","maiviolin.com") or u.query or u.fragment:raise ValueError("Unexpected sitemap record")
    paths.append(u.path or "/")
if len(paths)!=len(set(paths)):raise ValueError("Duplicate URLs")
concerts=sorted(p for p in paths if re.fullmatch(r"/(?:(?:en|de|zh-hant)/)?concerts/[a-z0-9-]+",p))
with ThreadPoolExecutor(max_workers=5) as pool:
    rows=list(pool.map(lambda p:concert_row(p,get(p)),concerts))
route_hash=hashlib.sha256(("\n".join(sorted(paths))+"\n").encode()).hexdigest()
print("PUBLIC_ROUTES",len(paths),route_hash,flush=True)
print("PUBLIC_CONCERT_PAGES",len(rows),digest(rows),flush=True)
