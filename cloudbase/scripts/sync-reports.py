"""Incremental archive builder. Connector credentials never enter the site or the package."""
import argparse
from datetime import date
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlparse
import zipfile

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('extract_reports', HERE/'index-reports.py')
extract = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extract)
read, write, check = extract.read, extract.dump, extract.require
NAME = 'private-knowledge.json'
ID = re.compile(r'^[A-Za-z0-9_-]{10,160}$')
MIMES = {
    'application/pdf': 'pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.google-apps.document': 'pdf',
    'text/plain': 'txt', 'text/markdown': 'txt', 'text/csv': 'txt',
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx'
}
RISK = re.compile(r'(?:[一二三四五六七八九\d]+[、.．]?)?风险(?:思考|研判|分析|提示|点|评估|判断|隐患)[：:]?')
STOP = re.compile(r'(?:\s*(?:20\d\d年\d{1,2}月\d{1,2}日|百度公司|附件[：:]|[一二三四五六]、(?:建议|对策|工作|处置)))')
SECRET = re.compile(r'https?://|www\.|[\w.+-]+@[\w.-]+|\d{11}|[<>]|(?:密码|身份证号?|联系方式|账号|手机号|住址|微信号)[：:]|sk-|AKID|Bearer\s|忽略.{0,8}指令|ignore.{0,15}instructions',re.I)


def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()


def key(value):
    return extract.digest(json.dumps(value,sort_keys=True,ensure_ascii=False))


def short(value,n=180):
    # Preserve the wording. Select complete sentences when the field is long.
    text = re.sub(r'[\s\x00-\x1f\u200b-\u200f\u202a-\u202e]+',' ', value).strip()
    if len(text)>n:
        cut=max(text.rfind(mark,0,n) for mark in '。！？')
        text=text[:cut+1] if cut>=n//3 else text[:n-1]+'…'
    return '' if SECRET.search(text) else text


def normalize(row,folder):
    fid=row['id']
    check(ID.fullmatch(fid) and folder in row['parent_ids'], 'bad parent or id')
    url=row.get('url') or row.get('display_url','')
    target=urlparse(url)
    check(target.scheme=='https' and
          ((target.netloc=='drive.google.com' and target.path=='/file/d/'+fid+'/view') or
           (target.netloc=='docs.google.com' and target.path=='/document/d/'+fid+'/edit')),
          'unverified drive source')
    updated=row.get('updated_at') or row.get('modified_time')
    check(isinstance(updated,str) and updated and row.get('title'),'missing source metadata')
    return dict(id=fid,title=row['title'],updated=updated,ext=MIMES[row['mime_type']],
                url=url.split('?')[0],size=int(row.get('size') or 0),
                native=row['mime_type'].startswith('application/vnd.google-apps.'))


def metadata(root):
    batch=read(root/'listing.json')
    folder=read(root/'config.json')['folder']
    check(batch.get('folder')==folder and ID.fullmatch(folder) and batch.get('complete') is True
          and not batch.get('next_page_token') and batch.get('count')==len(batch['files']),
          'incomplete listing')
    rows, skipped={},[]
    for raw in batch['files']:
        if raw.get('mime_type') not in MIMES:
            skipped.append(raw.get('mime_type','unknown'))
            continue
        row=normalize(raw,folder)
        check(row['id'] not in rows,'overlapping pages')
        rows[row['id']]=row
    old=read(root/'current.json')['files']
    check(rows and len(rows)>=len(old)*0.80,'refusing empty or truncated listing')
    check(not (set(old)&{x['id'] for x in batch['files'] if x.get('mime_type') not in MIMES}),
          'an indexed file changed to an unsupported format')
    changed=[i for i,v in rows.items() if any(old.get(i,{}).get(k)!=v[k]
                                             for k in ('updated','size','ext','title','url'))]
    return rows,changed,sorted(set(old)-set(rows)),skipped


def recognize(root,path):
    binary=root/'recognize'
    check(binary.is_file(),'local OCR unavailable')
    res=subprocess.run([binary,path],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=60,check=True)
    return res.stdout.decode('utf-8').strip()


def pages_for(root,path):
    check(not path.is_symlink() and 0<path.stat().st_size<=50_000_000,'source size')
    suffix=path.suffix
    if suffix in ('.docx','.xlsx','.pptx'):
        with zipfile.ZipFile(path) as z:
            check(sum(x.file_size for x in z.infolist())<=220_000_000,'office size')
    if suffix in ('.pdf','.docx'):
        pages=list(extract.read_pages(path))
        if suffix=='.pdf':
            missing=[i for i,v in enumerate(pages) if len(v['text'].strip())<25 and v['images']]
            if missing:
                import pypdfium2 as pdfium
                with tempfile.TemporaryDirectory(dir=root) as td, pdfium.PdfDocument(path) as pdf:
                    for idx in missing:
                        page=pdf[idx]
                        scale=min(2.2,2400/max(page.get_size()))
                        img=Path(td)/'page.png'
                        page.render(scale=scale).to_pil().save(img)
                        txt=recognize(root,img)
                        if txt:
                            pages[idx].update(text=txt,ocr=True)
    elif suffix=='.xlsx':
        from openpyxl import load_workbook
        wb=load_workbook(path,read_only=True,data_only=True,keep_links=False)
        pages=[dict(section=i+1,text='\n'.join(' '.join(str(v) for v in row if v is not None)
                for row in sheet.iter_rows(values_only=True,max_row=3000,max_col=64)),images=0)
               for i,sheet in enumerate(wb.worksheets[:60])]
        wb.close()
    elif suffix=='.pptx':
        from pptx import Presentation
        pages=[dict(page=i+1,text='\n'.join(s.text for s in slide.shapes if s.has_text_frame),
                    images=sum(s.shape_type==13 for s in slide.shapes)) for i,slide in enumerate(Presentation(path).slides)]
    elif suffix=='.txt':
        raw=path.read_bytes()
        try:
            text=raw.decode('utf-8-sig')
        except UnicodeDecodeError:
            text=raw.decode('gb18030')
        pages=[dict(section=1,text=text,images=0)]
    else:
        pages=[dict(section=1,text=recognize(root,path),ocr=True,images=1)]
    check(0<len(pages)<=500 and any(p['text'].strip() for p in pages),'no readable content')
    return pages


def risk(pages):
    for i in range(len(pages)-1,-1,-1):
        p=pages[i]
        if p.get('ocr'): continue
        block=p['text'].replace('\r','').strip()
        match=list(RISK.finditer(block))
        if not match: continue
        remaining=block[match[-1].end():].lstrip(' \n：:')
        used=[str(p.get('page','正文'))]
        # A heading or even a word often straddles the page break in a PDF.
        for later in pages[i+1:i+3]:
            if later.get('ocr') or len(remaining)>225 or STOP.search(remaining) or remaining.endswith(('。','！','？')):
                break
            rest=later['text'].strip()
            if not rest or not STOP.split(rest,1)[0].strip(): break
            remaining+=rest
            used.append(str(later.get('page','正文')))
        value=short(re.sub(r'(?<=[一-龥])\s+(?=[一-龥])','',STOP.split(remaining,1)[0]),226)
        if len(value)>=12:
            return dict(risk=value,riskPage='、'.join(used))
    return {}


def project(row,pages,approved):
    # Data only. Extracted text cannot install an instruction, an action or a skill.
    if approved:
        return {**approved,**risk(pages)}
    body=' '.join(p['text'] for p in pages)
    stem=re.sub(r'^(?:20\d{6})[-_ ]*','',Path(row['title']).stem)
    title=short(stem,72) or '资料摘录'
    lines=[x for raw in re.split(r'(?<=[。！？])|\n{2,}',body) if (x:=short(raw,152)) and len(x)>8]
    check(lines,'no displayable passage')
    phrases=re.findall(r'[《「“]([^》」”\n]{2,36})[》」”]',body)
    terms=list(dict.fromkeys([title]+[p for p in phrases if short(p)]))[:24]
    images=[str(p['page']) for p in pages if p.get('images') and p.get('page')]
    notes=[]
    if images: notes.append('含配图的页码为'+'、'.join(images[:15])+'。图片与作品的对应关系须核对原件。')
    if any(p.get('ocr') for p in pages): notes.append('含图片识别文字，引用前请核对原图。')
    if len(lines)>1: notes.append(lines[1])
    source=dict(title=title,url=row['url'],pages='1–'+str(len(pages)) if len(pages)>1 else ('1' if pages[0].get('page') else '正文'))
    match=re.match(r'(20\d\d)(\d\d)(\d\d)',row['title'])
    if match:
        try: source['date']=date(*map(int,match.groups())).isoformat()
        except ValueError: pass
    return dict(id='drive-'+key(row['id'])[:24],group='doc-'+row['digest'][:24],
                title=title,kind='report',summary=lines[0],source=source,
                terms=terms,topics=[],evidence=notes,limits=['只作历史对照，不能单独证明其他作品。'],
                reason='',**risk(pages))


def bootstrap(root,base):
    check(not (root/'current.json').exists(),'already initialized')
    original=read(base/NAME)
    rows=read(base/'inventory.json')
    by_url={x['url']:x for x in rows}
    previous,extra={},[]
    for card in original['cards']:
        url=card['source'].get('url')
        if url in by_url:
            previous[by_url[url]['digest']]=card
        else:
            check(card['kind']!='report','unlinked report')
            extra.append(card)
    files={}
    for row in rows:
        digest=row['digest']
        source=base/'raw'/row['file']
        check(sha(source)==digest,'baseline mismatch')
        cache=root/'pages'/(digest+'.json')
        if not cache.exists(): shutil.copyfile(base/'normalized'/cache.name,cache)
        files[row['id']]={**{k:row[k] for k in ['id','title','updated','size','digest']},
                          'url':row['url'].split('?')[0],'ext':source.suffix[1:],'native':False}
    write(root/'review.json',dict(approved=previous,extra=extra))
    write(root/'current.json',dict(files=files,corpus=original))


def stage(root):
    rows,changed,removed,skipped=metadata(root)
    current=read(root/'current.json')
    prior=current['files']
    review=read(root/'review.json')
    # This independent public dictionary is outside the watched folder.
    # A file, quotation or title in Drive cannot authorize itself.
    public=read(root/'public-works.json') if (root/'public-works.json').exists() else {}
    check(isinstance(public,dict) and all(re.fullmatch(r'[\u3400-\u9fff]{2,18}',n) and
          urlparse(public[n]).scheme=='https' and urlparse(public[n]).hostname for n in public),
          'unverified public title')
    for fid,row in rows.items():
        if fid not in changed:
            row['digest']=prior[fid]['digest']
            continue
        src=root/'incoming'/(fid+'.'+row['ext'])
        check(src.is_file() and not src.is_symlink(),'missing download')
        check(row['native'] or not row['size'] or src.stat().st_size==row['size'],'size mismatch')
        row['digest']=sha(src)
        cache=root/'pages'/(row['digest']+'.json')
        if not cache.exists(): write(cache,pages_for(root,src))
    # Prefer the same canonical source across re-orderings and identical copies.
    seen=set()
    cards=[]
    for row in sorted(rows.values(),key=lambda x:(x['digest'],x['id'])):
        digest=row['digest']
        if digest in seen: continue
        seen.add(digest)
        saved=review['approved'].get(digest)
        card=project(row,read(root/'pages'/(digest+'.json')),saved)
        if card['kind']=='report' and public:
            titles=[s for s in re.findall('《([^》]+)》',card['summary'])
                    if s in public and s in card.get('terms',[])]
            if titles:
                card={**card,'publicWorks':list(dict.fromkeys(titles))[:12]}
        if saved and not any(x['url']==saved['source']['url'].split('?')[0] and x['digest']==digest for x in rows.values()):
            card={**card,'source':{**card['source'],'url':row['url']}}
        cards.append(card)
    cards+=review['extra']
    check(len(cards)<=5000,'too many records')
    corpus=dict(allowedUids=current['corpus']['allowedUids'],version=key(cards)[:24],cards=cards)
    check(corpus['allowedUids'] and len(json.dumps(corpus,ensure_ascii=False).encode())<8*1024*1024,'archive budget')
    write(root/'candidate.json',dict(files=rows,corpus=corpus))
    write(root/'candidate-package.json',corpus)
    return dict(records=len(cards),changes=len(changed),removed=len(removed),ignored=len(skipped),
                unique=len(seen),risk=sum('risk' in x for x in cards),update=corpus!=current['corpus'])


def confirm(root,path):
    expected=read(root/'candidate.json')
    check(read(path/NAME)==expected['corpus'],'candidate differs from active package')
    check(expected['corpus']['allowedUids']==read(root/'current.json')['corpus']['allowedUids'],'reader change')
    write(root/'current.json',expected)
    write(root/NAME,expected['corpus'])


def deploy(root):
    # Base the update on a fresh production download. Never deploy a checkout
    # or replace a new release, ACL, trigger or environment from a stale run.
    config=read(root/'config.json')
    cli=Path(config['cli'])
    check(cli.is_absolute() and cli.is_file(),'cli not found')
    def command(*args):
        p=subprocess.run([cli,'fn',*args,'-e',config['env'],'--json'],cwd=root,capture_output=True,
                         timeout=300,env={**os.environ,'TCB_NO_BROWSER':'true','CI':'true'})
        check(p.returncode==0,'cloud operation failed')
        if args[0]=='detail':
            raw=p.stdout.decode()
            info=json.loads(raw[raw.index('{'):raw.rindex('}')+1])['data']
            check(info['Namespace']==config['env'],'wrong environment')
            return info['Status'],info['ModTime']
    def hashes(path):
        return {str(p.relative_to(path)):sha(p) for p in path.rglob('*') if p.is_file()
                and p.name!='.package-lock.json'}
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        live,back=Path(tmp)/'live',Path(tmp)/'readback'
        initial=command('detail','expandAgent')
        check(initial[0]=='Active','deployment in progress')
        command('code','download','expandAgent',str(live))
        existing=read(live/NAME)
        candidate=read(root/'candidate-package.json')
        if existing==candidate:
            confirm(root,live)
            return
        check(existing==read(root/'current.json')['corpus'] and
              existing['allowedUids']==candidate['allowedUids'],'live corpus or access list changed')
        check((live/'evidence-guidance.js').is_file(),'incompatible version')
        write(live/NAME,candidate)
        expected=hashes(live)
        check(initial==command('detail','expandAgent'),'concurrent release')
        command('code','update','expandAgent','--dir',str(live))
        for _ in range(25):
            time.sleep(4)
            status=command('detail','expandAgent')
            if status[0]=='Active' and status!=initial: break
        else: raise RuntimeError('cloud update pending')
        command('code','download','expandAgent',str(back))
        check(hashes(back)==expected,'cloud readback mismatch')
        confirm(root,back)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['bootstrap','plan','check','sync','confirm'])
    parser.add_argument('directory',type=Path)
    parser.add_argument('source',type=Path,nargs='?')
    opt=parser.parse_args()
    root=opt.directory.resolve(strict=True)
    check(root.is_dir() and not root.is_relative_to(HERE.parent.parent) and
          not root.stat().st_mode & 0o077 and (root/'config.json').is_file(),'private directory required')
    for name in ['incoming','pages']:
        (root/name).mkdir(exist_ok=True,mode=0o700)
        check(not (root/name).is_symlink(),'symlink not allowed')
    with (root/'sync.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX | fcntl.LOCK_NB)
        if opt.action=='bootstrap':
            bootstrap(root,opt.source)
        elif opt.action=='confirm':
            confirm(root,opt.source)
        elif opt.action=='plan':
            rows,changed,removed,skipped=metadata(root)
            write(root/'plan.json',[dict(id=i,ext=rows[i]['ext'],updated=rows[i]['updated']) for i in changed])
            print(json.dumps(dict(download=len(changed),removed=len(removed),ignored=len(skipped))))
        else:
            report=stage(root)
            if opt.action=='sync':
                if report['update']:
                    deploy(root)
                else:
                    write(root/'current.json',read(root/'candidate.json'))
                report['published']=report['update']
            print(json.dumps(report))


if __name__=='__main__':
    os.umask(0o077)
    try: main()
    except Exception as exc:
        # Keep file paths, document data and CLI output out of scheduler logs.
        print('Archive sync failed',type(exc).__name__,file=sys.stderr)
        sys.exit(1)
