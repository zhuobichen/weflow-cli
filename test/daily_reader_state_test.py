"""日报读态服务端：旧单 id 兼容、批量幂等/范围、坏输入、损坏保护、并发（合成数据）。

来源：weflow-daily-read-v2 checks/test_server_read.py；不联网、不读真实数据。
"""
import io,json,sys,tempfile,unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock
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
if __name__=='__main__':unittest.main()
