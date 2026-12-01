"""Read only the displayed fields of indexable public concert pages."""
import hashlib
import json
import re
from urllib.parse import urlsplit
from lxml import html

SITE = "https://maiviolin.com"
def normal(value):
    return " ".join(value.split())

def concert_row(path, body):
    if not re.fullmatch(r"/(?:(?:en|zh-hant|de)/)?concerts/[a-z0-9-]+", path):
        raise ValueError("Not a public concert path")
    doc = html.fromstring(body, parser=html.HTMLParser(encoding="utf-8"))
    if doc.xpath('string(//head/link[@rel="canonical"]/@href)').rstrip("/") != SITE + path:
        raise ValueError("The canonical URL is different")
    if any("noindex" in value.lower() for value in doc.xpath('//meta[translate(@name,"ROBTS","robts")="robots"]/@content')):
        raise ValueError("This page is excluded from indexing")
    detail, = doc.xpath('//main//article[contains(concat(" ",normalize-space(@class)," ")," concert-detail ")]')
    if "access-public" not in detail.get("class","").split() or "access-closed" in detail.get("class","").split():
        raise ValueError("This concert lacks an explicit public label")
    def take(expr):
        return normal("".join(detail.xpath(expr)))
    title=take('./h1//text()')
    if not title or re.search(r"(?:関係者限定|クローズド|貸切公演|private (?:event|engagement|concert)|closed (?:performance|event)|非公開演出|geschlossene veranstaltung)",title,re.I):
        raise ValueError("The title identifies a restricted event")
    day=take('.//*[@class="detail-full-date"]//text()')
    region=take('./p[@class="eyebrow"]//text()')
    venue=take('.//*[@class="detail-venue-heading"]/strong//text()')
    city=take('.//*[@class="detail-venue-heading"]/small//text()')
    sessions=[normal("".join(x.itertext())) for x in detail.xpath('.//*[@class="detail-performance-time"]/span')]
    status=take('./p[contains(concat(" ",@class," ")," detail-status ")]//text()')
    klass=next((k for k in ('cancelled','postponed') if detail.xpath('./p[contains(concat(" ",@class," ")," '+k+' ")]')), '')
    events=[]
    def visit(z):
        if isinstance(z,list):
            for it in z:visit(it)
        elif isinstance(z,dict):
            if z.get("@type")=="MusicEvent":
                events.append([str(z.get("startDate","")),str(z.get("endDate",""))])
            if "@graph" in z:visit(z["@graph"])
    for ld in doc.xpath('//script[@type="application/ld+json"]/text()'):
        visit(json.loads(ld))
    return [path,title,day,region,venue,city,sessions,status,klass,sorted(events)]
def digest(rows):
    data=json.dumps(sorted(rows,key=lambda r:r[0]),ensure_ascii=False,sort_keys=True,separators=(",",":")).encode()
    return hashlib.sha256(data).hexdigest()
