"""WF27-16 / D-293：导出回读脚本（scripts/export/readback.py）回归。

全在仓库外的临时目录生成夹具并以子进程运行脚本（cwd 也在临时目录），证明：
- 旧格式（raw JSON 数组、无 media 字段的 JSONL）与当前格式（weflow-message/v1、JSONL、CSV、XLSX…）都能读回；
- 损坏/截断/错误形状给出明确错误码（JSONL 带行号），不会把坏文件说成"读成功"；
- 脚本只用标准库，脱离仓库也能运行。
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
READBACK = ROOT / 'scripts' / 'export' / 'readback.py'


def run_readback(path: Path, as_json: bool = True):
    cmd = [sys.executable, str(READBACK), str(path)]
    if as_json:
        cmd.append('--json')
    proc = subprocess.run(cmd, cwd=str(path.parent), capture_output=True, text=True, encoding='utf-8', timeout=60)
    body = None
    if as_json and proc.stdout.strip():
        try:
            body = json.loads(proc.stdout)
        except json.JSONDecodeError:
            body = None
    return proc, body


def make_min_xlsx(path: Path, rows: int) -> None:
    content_types = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'
    sheet_rows = ''.join('<row r="%d"><c r="A%d"><v>x</v></c></row>' % (i + 1, i + 1) for i in range(rows))
    sheet = ('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
             + sheet_rows + '</sheetData></worksheet>')
    with zipfile.ZipFile(path, 'w') as zf:
        zf.writestr('[Content_Types].xml', content_types)
        zf.writestr('xl/worksheets/sheet1.xml', sheet)


class ExportReadbackTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix='weflow-readback-'))

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def write(self, name: str, content: str | bytes) -> Path:
        p = self.tmp / name
        if isinstance(content, bytes):
            p.write_bytes(content)
        else:
            p.write_text(content, encoding='utf-8')
        return p

    # ---- 旧格式与当前格式都能读回 ----

    def test_old_raw_json_array_reads_back(self):
        # 旧版 raw 导出形态：顶层数组、没有 envelope/coverage、没有 mediaKind/mediaName
        p = self.write('old_raw.json', json.dumps([
            {'localId': 1, 'createTime': 1700000000, 'senderUsername': 'A', 'parsedContent': '第一句'},
            {'localId': 2, 'createTime': 1700000060, 'senderUsername': 'B', 'parsedContent': '第二句', 'media': 'a.jpg'},
        ], ensure_ascii=False))
        proc, out = run_readback(p)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(out['ok'])
        self.assertEqual(out['schema'], 'weflow-export/raw')
        self.assertEqual(out['count'], 2)
        self.assertEqual(out['oldestCreateTime'], 1700000000)
        self.assertEqual(out['newestCreateTime'], 1700000060)
        self.assertIn('parsedContent', out['fields'])
        self.assertEqual(out['name'], 'old_raw.json')
        self.assertGreater(out['bytes'], 0)

    def test_weflow_v1_envelope_reads_back_with_coverage_and_meta(self):
        env = {
            'schema': 'weflow-message/v1', 'source': 'weflow-cli', 'generatedAt': '2026-01-01T00:00:00.000Z',
            'messages': [{'localId': 1, 'createTime': 1700000000, 'senderUsername': 'A', 'parsedContent': 'x'}],
            'coverage': {'requestedLimit': 100, 'returned': 1, 'mayHaveMore': False},
            'meta': {'coverage': 'partial', 'warnings': ['SHARD_UNREADABLE'], 'failure': {'code': 'x'}},
        }
        p = self.write('v1.json', json.dumps(env, ensure_ascii=False))
        proc, out = run_readback(p)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(out['schema'], 'weflow-message/v1')
        self.assertEqual(out['count'], 1)
        self.assertEqual(out['coverage'], {'requestedLimit': 100, 'returned': 1, 'mayHaveMore': False})
        self.assertEqual(out['meta']['coverage'], 'partial')
        self.assertEqual(out['meta']['warnings'], ['SHARD_UNREADABLE'])
        self.assertTrue(out['meta']['failure'])

    def test_old_jsonl_without_media_and_new_jsonl_with_media(self):
        old = self.write('old.jsonl', '{"localId":1,"createTime":1700000000,"parsedContent":"a"}\n'
                                    '{"localId":2,"createTime":1700000001,"parsedContent":"b"}\n')
        proc, out = run_readback(old)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(out['format'], 'jsonl')
        self.assertEqual(out['count'], 2)
        self.assertFalse(out['hasMedia'])
        self.assertEqual(out['oldestCreateTime'], 1700000000)

        new = self.write('new.jsonl', '{"localId":1,"createTime":1700000000,"media":"a.jpg","mediaKind":"image"}\n\n'
                                      '{"localId":2,"createTime":1700000002,"parsedContent":"b"}\n')
        proc2, out2 = run_readback(new)
        self.assertEqual(proc2.returncode, 0, proc2.stderr)
        self.assertEqual(out2['count'], 2)
        self.assertTrue(out2['hasMedia'])
        self.assertEqual(out2['newestCreateTime'], 1700000002)

    def test_csv_bom_and_quoted_multiline_rows(self):
        content = ('\ufefftime,sender,type,content\r\n'
                   '2026-01-01 10:00:00,A,1,"a,b ""quoted"""\r\n'
                   '2026-01-01 10:00:01,B,1,"第一行\n第二行"\r\n')
        p = self.write('chat.csv', content.encode('utf-8'))
        proc, out = run_readback(p)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(out['format'], 'csv')
        self.assertEqual(out['count'], 2)
        self.assertTrue(out['hasBom'])
        self.assertEqual(out['fields'], ['time', 'sender', 'type', 'content'])

    def test_xlsx_reads_back_by_zip_rows(self):
        p = self.tmp / 'chat.xlsx'
        make_min_xlsx(p, rows=3)  # 表头 + 2 条
        proc, out = run_readback(p)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(out['format'], 'xlsx')
        self.assertEqual(out['count'], 2)
        self.assertEqual(out['rows'], 3)

    def test_text_html_md_artifacts_structural_readback(self):
        txt = self.write('chat.txt', '[2026/1/1 10:00:00] A: 你好\n[2026/1/1 10:00:01] B: 在\n续行\n')
        proc, out = run_readback(txt)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(out['format'], 'txt')
        self.assertIsNone(out['count'], '文本行数不等于消息数，count 保持 null')
        self.assertEqual(out['approxCount'], 2)
        self.assertEqual(out['lines'], 3)

        html = self.write('chat.html', '<!doctype html><html><head><title>聊天记录</title></head>'
                                        '<body><div class="msg">hi</div></body></html>')
        proc, out = run_readback(html)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(out['format'], 'html')
        self.assertIsNone(out['count'])
        self.assertEqual(out['title'], '聊天记录')
        self.assertEqual(out['approxCount'], 1)

        md = self.write('chat.md', '**A** 2026-01-01 10:00\n\nhello\n\n**B** 2026-01-01 10:01\n\nworld\n')
        proc, out = run_readback(md)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(out['format'], 'md')
        self.assertIsNone(out['count'])
        self.assertEqual(out['approxCount'], 2)

    def test_human_output_without_json(self):
        p = self.write('ok.json', '[{"localId":1,"createTime":1700000000}]')
        proc, _ = run_readback(p, as_json=False)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn('回读成功', proc.stdout)
        self.assertIn('消息数 1', proc.stdout)

    # ---- 损坏 / 错误形状要明确失败 ----

    def test_corrupt_and_wrong_shapes_fail_loudly(self):
        cases = []
        cases.append(('empty.json', b'', 'EMPTY_FILE'))
        cases.append(('bad.json', b'{"schema":"weflow-message/v1", "messages": [', 'INVALID_JSON'))
        cases.append(('empty_array.json', b'[]', 'EMPTY_EXPORT'))
        cases.append(('empty_envelope.json', b'{"schema":"weflow-message/v1","messages":[]}', 'EMPTY_EXPORT'))
        cases.append(('bad_envelope.json', b'{"schema":"weflow-message/v1","messages":{}}', 'INVALID_ENVELOPE'))
        cases.append(('unknown.json', b'{"hello":"world"}', 'UNKNOWN_SCHEMA'))
        cases.append(('not_obj.json', b'["just-a-string"]', 'INVALID_MESSAGE'))
        cases.append(('bad_line.jsonl', b'{"localId":1}\n{not-json}\n', 'INVALID_JSONL'))
        cases.append(('empty.jsonl', b'\n\n', 'EMPTY_EXPORT'))
        cases.append(('wrong_header.csv', b'time,sender,content\n1,2,3\n', 'UNSUPPORTED_CSV_HEADER'))
        cases.append(('header_only.csv', b'time,sender,type,content\n', 'EMPTY_EXPORT'))
        cases.append(('empty.txt', b'   \n', 'EMPTY_FILE'))
        cases.append(('truncated.html', b'<html><body>half', 'TRUNCATED_HTML'))
        cases.append(('not_html.html', b'plain text', 'NOT_HTML'))
        cases.append(('chat.bin', b'whatever', 'UNSUPPORTED_FORMAT'))
        for name, raw, code in cases:
            with self.subTest(name=name):
                p = self.write(name, raw)
                proc, out = run_readback(p)
                self.assertEqual(proc.returncode, 1, f'{name}: {proc.stdout} {proc.stderr}')
                self.assertIsNotNone(out, f'{name}: 应输出 JSON 错误')
                self.assertFalse(out['ok'])
                self.assertEqual(out['code'], code, f'{name}: {out}')

    def test_jsonl_bad_line_reports_line_number(self):
        p = self.write('line3.jsonl', '{"localId":1}\n{"localId":2}\n{"broken": \n')
        proc, out = run_readback(p)
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(out['code'], 'INVALID_JSONL')
        self.assertEqual(out['line'], 3)

    def test_corrupt_xlsx_and_missing_file(self):
        bad_zip = self.write('broken.xlsx', b'not-a-zip')
        proc, out = run_readback(bad_zip)
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(out['code'], 'INVALID_XLSX')

        missing = self.tmp / 'nope.json'
        proc, out = run_readback(missing)
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(out['code'], 'NOT_FOUND')


    # ---- WF27-24：覆盖缺口 / 缺字段保留不确定性（与独立消费者同口径） ----

    def test_partial_v1_reports_gaps_and_field_gaps(self):
        env = {
            'schema': 'weflow-message/v1', 'source': 'weflow-cli', 'generatedAt': '2026-01-01T00:00:00.000Z',
            'coverage': {'requestedFrom': 1704067200, 'requestedTo': 1704153600, 'requestedLimit': 100,
                         'returned': 3, 'mayHaveMore': True},
            'meta': {'coverage': 'partial', 'shards': {'scanned': 3, 'opened': 2, 'failed': 1},
                     'warnings': ['SHARD_READ_FAILED', 'RANGE_TRUNCATED_EARLY'], 'failure': {'code': 'x'}},
            'messages': [
                {'localId': 1, 'isSend': False, 'createTime': 1704067200, 'localType': 1, 'messageType': 'text',
                 'senderUsername': 'A', 'parsedContent': 'ok', 'rawContent': 'ok'},
                {'localId': 2, 'isSend': False, 'localType': 9999, 'senderDisplay': '仅显示名',
                 'parsedContent': '缺时间/缺发送者/未知类型'},
                {'localId': 3, 'isSend': True, 'createTime': 1704067300, 'localType': 1, 'messageType': 'text',
                 'senderUsername': 'B'},
            ],
        }
        p = self.write('partial.json', json.dumps(env, ensure_ascii=False))
        proc, out = run_readback(p)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(out['ok'])
        self.assertEqual(out['completeness'], 'partial')
        codes = [g['code'] for g in out['gaps']]
        for code in ('COVERAGE_PARTIAL', 'SHARD_READ_FAILED', 'RANGE_TRUNCATED_EARLY', 'SHARDS_FAILED',
                     'FAILURE_REPORTED', 'MAY_HAVE_MORE', 'MISSING_FIELDS', 'UNKNOWN_TYPE', 'TIME_BOUNDS_PARTIAL'):
            self.assertIn(code, codes)
        # 既有 coverage 字段仍按输入展示（不补默认值）
        self.assertEqual(out['coverage'], {'requestedFrom': 1704067200, 'requestedTo': 1704153600,
                                           'requestedLimit': 100, 'returned': 3, 'mayHaveMore': True})
        self.assertEqual(out['fieldGaps']['messagesWithoutCreateTime'], 1)
        self.assertEqual(out['fieldGaps']['messagesWithoutSenderIdentity'], 1)
        self.assertEqual(out['fieldGaps']['messagesWithoutAnyContent'], 1)
        self.assertEqual(out['fieldGaps']['messagesWithUnknownType'], 1)
        self.assertEqual(out['fieldGaps']['missingFieldCounts'],
                         {'createTime': 1, 'messageType': 1, 'parsedContent': 1, 'rawContent': 2, 'senderUsername': 1})
        self.assertEqual(out['failure']['code'], 'x')

    def test_legacy_raw_and_jsonl_report_unverified_not_complete(self):
        p = self.write('legacy.json', json.dumps([
            {'localId': 1, 'createTime': 1704067200, 'senderUsername': 'A', 'parsedContent': '旧消息'},
        ], ensure_ascii=False))
        proc, out = run_readback(p)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(out['completeness'], 'unverified')
        self.assertIn('OLD_FORMAT_NO_ENVELOPE', [g['code'] for g in out['gaps']])
        self.assertIn('COVERAGE_UNKNOWN', [g['code'] for g in out['gaps']])

        j = self.write('legacy.jsonl', '{"localId":1,"createTime":1704067200,"parsedContent":"旧行"}\n')
        proc2, out2 = run_readback(j)
        self.assertEqual(proc2.returncode, 0, proc2.stderr)
        self.assertEqual(out2['completeness'], 'unverified')
        self.assertEqual([g['code'] for g in out2['gaps']][:1], ['NO_COVERAGE_METADATA'])


if __name__ == '__main__':
    unittest.main()
