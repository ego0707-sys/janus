"""Private, offline archive preparation. Source text stays in the operator's directory.
Only a digest-pinned, explicitly reviewed projection is eligible for packaging.
"""
import argparse
from datetime import date
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import unicodedata

ROOT = Path(__file__).resolve().parents[2]
URL = re.compile(r'https://drive\.google\.com/file/d/([A-Za-z0-9_-]+)/view(?:\?usp=drivesdk)?')
BAD = re.compile(r'https?://|\b[\w.+-]+@[\w.-]+\.[a-z]+|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dXx]|[\x00-\x1f\u202a-\u202e\u2066-\u2069]|[<>]|(?:账号|地址|手机|真名|身份证)[：:]|(?:sk-|AKID)[a-zA-Z0-9]{10}', re.I)


def digest(value):
    return hashlib.sha256(value if isinstance(value, bytes) else value.encode()).hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def dump(path, obj):
    with tempfile.NamedTemporaryFile("w", dir=path.parent, encoding="utf-8", delete=False) as out:
        tmp = Path(out.name)
        try:
            json.dump(obj, out, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
            out.flush()
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def require(ok, note):
    if not ok:
        raise ValueError(note)


def normalize(s):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", s))


def read_pages(path):
    if path.suffix == ".pdf":
        from pypdf import PdfReader
        pdf = PdfReader(path)
        require(0 < len(pdf.pages) <= 500, "page limit")
        for i, p in enumerate(pdf.pages, 1):
            resources = p.get("/Resources") or {}
            objects = resources.get_object().get("/XObject") if resources else None
            images = sum(ref.get_object().get("/Subtype") == "/Image"
                         for ref in objects.get_object().values()) if objects else 0
            text = (p.extract_text() or "").encode("utf-8", "replace").decode()
            yield {"page": i, "text": text, "images": images}
    else:
        from docx import Document
        doc = Document(path)
        texts = [p.text for p in doc.paragraphs]
        texts.extend(c.text for t in doc.tables for row in t.rows for c in row.cells)
        yield {"section": 1, "text": "\n".join(texts), "images": len(doc.inline_shapes)}


def extract(base):
    rows, failures, seen = [], [], set()
    for entry in read(base/"library.json"):
        name = entry["file"]
        require(re.fullmatch(r"[a-zA-Z0-9_-]{1,90}\.(?:pdf|docx)", name) and name not in seen, "file name")
        seen.add(name)
        src = base/"raw"/name
        link = (URL.fullmatch(entry["url"]) if name.endswith(".pdf") else
                re.fullmatch(r"https://docs\.google\.com/document/d/([\w-]+)/edit(?:\?.*)?",entry["url"]))
        require(link and entry["id"] == link[1], "source mismatch")
        try:
            require(not src.is_symlink() and 0 < src.stat().st_size == entry["size"] <= 50_000_000, "file size")
            sha = digest(src.read_bytes())
            dest = base/"normalized"/(sha+".json")
            if not dest.exists():
                pages = list(read_pages(src))
                dump(dest, pages)
            pages = read(dest)
            text = normalize("".join(p["text"] for p in pages))
            dates = re.findall(r'20[0-9]{2}年[0-9]{1,2}月[0-9]{1,2}日', text[-120:])
            rows.append({**entry, "digest": sha, "textHash": digest(text) if len(text) > 160 else sha,
                         "length": len(text), "pages": len(pages), "dateHint": dates[-1] if dates else "",
                         "figures": [p.get("page", 0) for p in pages if p["images"]]})
        except Exception as error:
            failures.append([name, type(error).__name__])
    dump(base/"inventory.json", rows)
    print(json.dumps({"documents": len(rows), "unique": len({r["textHash"] for r in rows}),
                      "failures": failures}))
    if failures:
        sys.exit(1)


def text_field(s, size):
    require(isinstance(s, str) and 0 < len(s.strip()) <= size and not BAD.search(s), "invalid or sensitive field")
    return s.strip()


def fields(row, name, n, size):
    items = row.get(name, [])
    require(isinstance(items, list) and len(items) <= n, name)
    return [text_field(s, size) for s in items]


def package(base):
    inventory = {r["digest"]: r for r in read(base/"inventory.json")}
    owners = read(base/"access.json")["allowedUids"]
    require(isinstance(owners, list) and owners and all(isinstance(v, str) and re.fullmatch(r'[\w.-]{3,128}', v) for v in owners), "no authorized UID")
    ids, groups, cards = set(), {}, []
    for line, row in enumerate(read(base/"reviewed.json"), 1):
        try:
            sha = row["digest"]
            require(row.get("approved") is True and re.fullmatch("[a-f0-9]{64}", sha), "approval or hash")
            kind = row["kind"]
            require(kind in ("report", "reject", "pending"), "invalid kind")
            group = text_field(row["group"], 80)
            require(re.fullmatch(r'[A-Za-z0-9_.-]+', group), "group")
            card = {"kind":kind, "group":group, "id":"ref-"+digest(sha+"|"+kind)[:24],
                    "title":text_field(row["title"], 100), "summary":text_field(row["summary"],360),
                    "terms":fields(row,"terms",28,45), "topics":fields(row,"topics",12,40),
                    "limits":fields(row,"limits",3,180), "evidence":fields(row,"evidence",3,180),
                    "reason":text_field(row["reason"],240)}
            require(card["id"] not in ids and card["limits"], "duplicate or missing boundary")
            ids.add(card["id"])
            source = {"title":text_field(row["sourceTitle"],120), "date":"", "pages":""}
            if kind == "report":
                item = inventory[sha]
                require(groups.setdefault(item["textHash"],group) == group, "same text in different groups")
                require(digest((base/"raw"/item["file"]).read_bytes()) == sha, "source changed")
                page_list = row["pages"]
                require(isinstance(page_list, list) and page_list and page_list == sorted(set(page_list))
                        and all(type(p) is int and 1 <= p <= item["pages"] for p in page_list), "page numbers")
                pages = read(base/"normalized"/(sha+".json"))
                excerpts = [normalize(pages[p-1]["text"]) for p in page_list]
                for quote in row.get("anchors",[]):
                    require(normalize(quote) and any(normalize(quote) in p for p in excerpts), "unverified reference")
                require(row.get("anchors"), "no anchor")
                require(item["file"].endswith(".pdf") and URL.fullmatch(item["url"]), "PDF source")
                source.update(url=item["url"], pages="、".join(map(str,page_list)))
            else:
                source_file = base/"rulings"/(sha+".txt")
                require(digest(source_file.read_bytes()) == sha, "ruling changed")
            if row.get("date"):
                source["date"] = date.fromisoformat(row["date"]).isoformat()
            card["source"] = source
            cards.append(card)
        except Exception as e:
            raise ValueError(f"review row {line}: {e}") from None
    require(0 < len(cards) <= 5000, "corpus size")
    version = digest(json.dumps(cards, sort_keys=True))[:24]
    dump(base/"private-knowledge.json", {"version":version, "cards":cards, "allowedUids":owners})
    print(json.dumps({"version":version, "cards":len(cards), "groups":len(set(c["group"] for c in cards))}))


if __name__ == "__main__":
    os.umask(0o077)
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("action", choices=["extract","package"])
    args.add_argument("directory", type=Path)
    opt = args.parse_args()
    base = opt.directory.resolve(strict=True)
    require(not base.is_relative_to(ROOT) and base.is_dir() and not base.stat().st_mode & 0o077,
            "choose a private directory outside the site")
    for child in ("raw","rulings","normalized"):
        (base/child).mkdir(exist_ok=True)
        require(not (base/child).is_symlink(), "invalid directory")
    (extract if opt.action=="extract" else package)(base)
