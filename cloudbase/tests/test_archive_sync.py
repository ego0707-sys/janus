"""Private archive sync checks, with synthetic files and no external service."""
import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

s = importlib.util.spec_from_file_location('archive_sync',Path(__file__).resolve().parents[1]/'scripts/sync-reports.py')
sync = importlib.util.module_from_spec(s)
s.loader.exec_module(sync)
folder='demo-folder-345678'
owner='synthetic-reader'


def item(i,stamp="2026-04-04"):
    fid=f"fake-source-item-{i}"
    return dict(id=fid,title=f"风车展览{i}.txt",mime_type='text/plain',updated_at=stamp,parent_ids=[folder],
                url=f'https://drive.google.com/file/d/{fid}/view')


class SyncTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        for k in ['incoming','pages']: (self.root/k).mkdir()
        self.write('config',dict(folder=folder,env='sandbox',cli='/synthetic'))
        self.write('review',dict(approved={},extra=[]))
        self.write('current',dict(corpus=dict(allowedUids=[owner],cards=[],version='test'),files={}))
        self.rows=[item(i) for i in range(6)]
        self.listing()
        for i,row in enumerate(self.rows):
            self.save(row, i if i<5 else 4)
    def write(self,k,value):
        sync.write(self.root/(k+'.json'),value)
    def listing(self):
        self.write('listing',dict(folder=folder,count=len(self.rows),files=self.rows,complete=True))
    def save(self,row,i):
        (self.root/'incoming'/(row['id']+'.txt')).write_text(f'公园有一处风车展览，分为{i}个展位。\n二、风险思考\n展台文字更改可能影响观众理解，需对照原件。')
    def commit(self):
        self.write('current',sync.read(self.root/'candidate.json'))
    def test_duplicates_replay_change_and_removed(self):
        r=sync.stage(self.root)
        self.assertEqual((r['records'],r['risk'],r['changes']),(5,5,6))
        self.commit()
        self.rows.reverse()
        self.listing()
        self.assertFalse(sync.stage(self.root)['update'])
        self.rows[-1]=item(0,'updated')
        self.save(self.rows[-1],33)
        self.listing()
        self.assertEqual(len(sync.metadata(self.root)[1]),1)
        self.assertTrue(sync.stage(self.root)['update'])
        self.commit()
        self.rows.pop()
        self.listing()
        self.assertEqual(sync.stage(self.root)['records'],4)
        obj=sync.read(self.root/'candidate-package.json')
        self.assertEqual(obj['allowedUids'],[owner])
        self.assertFalse(any('33个展位' in x['summary'] for x in obj['cards']))
    def test_invalid_source_and_incomplete_listing_fail_closed(self):
        sync.stage(self.root)
        self.commit()
        before=sync.read(self.root/'current.json')
        for change in [dict(parent_ids=['other']),dict(id='../file'),dict(url='https://unrelated.invalid/view')]:
            self.rows[0]={**item(0),**change}
            self.listing()
            with self.assertRaises(ValueError): sync.stage(self.root)
        self.rows=self.rows[1:3]
        self.listing()
        with self.assertRaises(ValueError): sync.stage(self.root)
        self.assertEqual(sync.read(self.root/'current.json'),before)
    def test_partial_download_cannot_advance_state(self):
        sync.stage(self.root)
        self.commit()
        self.rows.append(item(1234))
        self.listing()
        with self.assertRaises(ValueError): sync.stage(self.root)
        self.assertEqual(len(sync.read(self.root/'current.json')['files']),6)
    def test_title_in_report_is_not_its_own_permission(self):
        src=self.root/'incoming'/(self.rows[0]['id']+'.txt')
        src.write_text('公园展台的配乐是《晴山》《未刊文字》。\n有一组风车。')
        sync.stage(self.root)
        cards=lambda: sync.read(self.root/'candidate-package.json')['cards']
        self.assertFalse(any('publicWorks' in row for row in cards()))
        self.write('public-works',{'晴山':'https://example.org/song/1'})
        sync.stage(self.root)
        self.assertEqual([row['publicWorks'] for row in cards() if 'publicWorks' in row],[['晴山']])
        self.write('public-works',{'晴山':'file:///missing'})
        with self.assertRaises(ValueError): sync.stage(self.root)
    def test_boundary_and_ocr(self):
        text=sync.risk([dict(page=3,text='二、风险思考\n缺少上下文时，图文容易引起误'),
                        dict(page=4,text='解，需要核对作品时间。\n2026年4月12日')])
        self.assertEqual(text['riskPage'],'3、4')
        self.assertIn('误解',text['risk'])
        self.assertNotIn('2026',text['risk'])
        with patch.object(sync,'recognize',return_value='河岸观景台更换新风车，黄色叶片增加一组。'):
            path=self.root/'abc.jpg'
            path.write_bytes(b'placeholder')
            pages=sync.pages_for(self.root,path)
            card=sync.project(dict(id='i',digest='a'*64,title='彩色风车.jpg',url='test'),pages,None)
            self.assertTrue(any("识别文字" in e for e in card['evidence']))
    def test_no_privilege_change_on_publish(self):
        sync.stage(self.root)
        v=sync.read(self.root/'candidate.json')
        v['corpus']['allowedUids']=[owner,'someone-else']
        self.write('private-knowledge',v['corpus'])
        self.write('candidate',v)
        with self.assertRaises(ValueError): sync.confirm(self.root,self.root)
        self.assertEqual(sync.read(self.root/'current.json')['corpus']['allowedUids'],[owner])


if __name__=="__main__":
    unittest.main()
