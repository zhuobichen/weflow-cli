"""日报读态服务端：旧单 id 兼容、批量幂等/范围、坏输入、损坏保护、并发（合成数据）。

来源：weflow-daily-read-v2 checks/test_server_read.py；不联网、不读真实数据。
"""
import io,json,sys,tempfile,threading,time,unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch
sys.path.insert(0,str(Path.cwd()/'scripts'))
from fav_server import FavHandler

class ReadingState(unittest.TestCase):
    def setUp(self):
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.day=Path(folder.name)
        self.file=self.day/'.read_state.json'
    def request(self,data):
        body=json.dumps(data).encode()
        h=object.__new__(FavHandler)
        h.date_dir=str(self.day)
        h.headers={'Content-Length':str(len(body))}
        h.rfile=io.BytesIO(body)
        h._send_json=Mock()
        h.send_error=Mock()
        h._handle_read_toggle()
        return h
    def test_legacy(self):
        for action in ('read','unread'):
            self.request({'id':'AI/1.md'})._send_json.assert_called_once_with({'id':'AI/1.md','action':action,'ok':True})
    def test_repeats_and_scope(self):
        self.request({'id':'other'})
        for value in [True,True,False,False]:
            self.request({'ids':['A','B'],'read':value})
            self.assertEqual(set(json.loads(self.file.read_text())),{'other','A','B'} if value else {'other'})
    def test_bad_input(self):
        for data in [{'ids':['a'],'read':'false'},{'ids':['a']},{'ids':[],'read':True},{'ids':['a']*25,'read':True},None]:
            self.request(data).send_error.assert_called_once_with(400)
        self.assertFalse(self.file.exists())
    def test_corrupt_file_is_preserved(self):
        self.file.write_text('{bad')
        with self.assertRaises(ValueError): self.request({'ids':['A'],'read':True})
        self.assertEqual(self.file.read_text(),'{bad')
    def test_concurrent(self):
        ids=[f'AI/{i}.md' for i in range(32)]
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(lambda name:self.request({'ids':[name],'read':True}),ids))
        self.assertEqual(set(json.loads(self.file.read_text())),set(ids))


class NotesStateTests(unittest.TestCase):
    """笔记保存：坏文件不当空数据、锁内读改写+原子替换、并发不丢更新。"""
    def setUp(self):
        folder=tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup)
        self.day=Path(folder.name); self.file=self.day/'notes.json'
    def handler(self,body):
        raw=json.dumps(body).encode()
        h=object.__new__(FavHandler); h.date_dir=str(self.day); h.path='/api/notes'
        h.headers={'Content-Length':str(len(raw))}; h.rfile=io.BytesIO(raw)
        h._send_json=Mock(); h.send_error=Mock(); return h
    def add(self,article,text):
        h=self.handler({'article':article,'text':text,'note':''})
        h._handle_notes_post(); return h
    def leftovers(self):
        return [p.name for p in self.day.iterdir() if p.name!='notes.json']
    def test_add_then_get(self):
        self.add('A','第一条'); self.add('A','第二条')
        data=json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual([n['text'] for n in data['A']],['第一条','第二条'])
    def test_corrupt_file_is_preserved_and_save_fails(self):
        self.file.write_text('{"A": [',encoding='utf-8')
        with self.assertRaises(ValueError): self.add('A','新笔记')
        self.assertEqual(self.file.read_text(encoding='utf-8'),'{"A": [','坏文件必须原样保留')
        self.assertEqual(self.leftovers(),[],'失败后不留临时文件')
    def test_non_dict_state_is_rejected(self):
        self.file.write_text('[]',encoding='utf-8')
        with self.assertRaises(ValueError): self.add('A','新')
        self.assertEqual(self.file.read_text(encoding='utf-8'),'[]')
    def test_concurrent_saves_keep_every_note(self):
        texts=[f'并发笔记 {i}' for i in range(24)]
        with ThreadPoolExecutor(8) as pool:
            handlers=list(pool.map(lambda t:self.add('A',t),texts))
        self.assertTrue(all(h._send_json.call_args[0][0].get('ok') for h in handlers))
        data=json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(sorted(n['text'] for n in data['A']),sorted(texts),'并发保存不能丢更新')
    def test_save_waits_for_the_lock_before_reading(self):
        lock=FavHandler._notes_lock
        result=[]
        t=threading.Thread(target=lambda: result.append(self.add('A','锁内保存')))
        lock.acquire()
        try:
            t.start(); time.sleep(0.25)
            self.assertTrue(t.is_alive(),'保存应等待锁')
            self.assertFalse(self.file.exists(),'拿不到锁之前不能写文件')
        finally:
            lock.release()
        t.join(5)
        self.assertFalse(t.is_alive())
        self.assertEqual(len(result),1)
        self.assertIn('锁内保存',self.file.read_text(encoding='utf-8'))
    def test_write_failure_keeps_old_file_and_cleans_tmp(self):
        self.add('A','旧笔记')
        old=self.file.read_text(encoding='utf-8')
        with patch('fav_server.os.replace',side_effect=OSError('busy (simulated)')):
            with self.assertRaises(OSError): self.add('A','新笔记')
        self.assertEqual(self.file.read_text(encoding='utf-8'),old,'写失败不能截断旧文件')
        self.assertEqual(self.leftovers(),[],'失败后不留临时文件')


class FavsStateTests(unittest.TestCase):
    """收藏切换：坏文件不当空列表、锁内读改写+原子替换、并发不丢收藏。"""
    def setUp(self):
        folder=tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup)
        self.day=Path(folder.name); (self.day/'收藏').mkdir()
        self.file=self.day/'.fav_state.json'
    def toggle(self,article_id):
        raw=json.dumps({'id':article_id}).encode()
        h=object.__new__(FavHandler); h.date_dir=str(self.day)
        h.headers={'Content-Length':str(len(raw))}; h.rfile=io.BytesIO(raw)
        h._send_json=Mock(); h.send_error=Mock(); h._handle_fav_toggle(); return h
    def test_corrupt_file_is_preserved_and_toggle_fails(self):
        self.file.write_text('{bad',encoding='utf-8')
        with self.assertRaises(ValueError): self.toggle('a')
        self.assertEqual(self.file.read_text(encoding='utf-8'),'{bad','坏文件必须原样保留')
    def test_non_list_state_is_rejected(self):
        self.file.write_text('{"a": 1}',encoding='utf-8')
        with self.assertRaises(ValueError): self.toggle('a')
        self.assertEqual(self.file.read_text(encoding='utf-8'),'{"a": 1}')
    def test_concurrent_toggles_keep_every_favorite(self):
        ids=[f'article-{i}' for i in range(16)]
        with ThreadPoolExecutor(8) as pool:
            handlers=list(pool.map(self.toggle,ids))
        self.assertTrue(all(h._send_json.call_args[0][0].get('ok') for h in handlers))
        data=json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(sorted(data),sorted(ids),'并发收藏不能互相覆盖')
    def test_toggle_waits_for_the_lock_before_reading(self):
        lock=FavHandler._fav_lock
        result=[]
        t=threading.Thread(target=lambda: result.append(self.toggle('locked-item')))
        lock.acquire()
        try:
            t.start(); time.sleep(0.25)
            self.assertTrue(t.is_alive(),'收藏切换应等待锁')
            self.assertFalse(self.file.exists(),'拿不到锁之前不能写文件')
        finally:
            lock.release()
        t.join(5)
        self.assertFalse(t.is_alive())
        self.assertEqual(len(result),1)
        self.assertEqual(json.loads(self.file.read_text(encoding='utf-8')),['locked-item'])


if __name__=='__main__':unittest.main()
