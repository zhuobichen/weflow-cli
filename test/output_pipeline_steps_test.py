"""D2：pipeline 的真实步骤结果通过私有结果文件交给 Node（不解析中文日志）。

判据：
- `WEFLOW_PIPELINE_RESULT_FILE` 指向的文件在结束时（含提前退出/主步骤失败）写出完整 JSON；
- `steps` 的状态只取 ok / failed / skipped / not_requested：默认关闭的 vault/wiki 是
  not_requested，显式关闭的是 skipped，真正跑过的按退出码记 ok/failed；
- 主步骤成功但分类/HTML 失败时进程仍按旧约定退出 0，但结果里必须记 failed；目录里
  留着旧 HTML 不能被当成这次 HTML 成功；
- 主步骤失败退出 1 并记录 failed；后续未执行步骤记 skipped（不是 ok）；
- 不跑真实脚本/网络/数据：run_step 被替身替换，输出根与配置指向临时目录。
"""
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import _utils  # noqa: E402

spec = importlib.util.spec_from_file_location('output_pipeline_steps', SCRIPTS / 'pipeline.py')
pipeline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pipeline)

STEP_IDS = [
    'biz_daily', 'classify_daily', 'vault_sync', 'wiki_compile',
    'generate_html', 'enrich_backlinks', 'create_reading_notes', 'generate_ai_report',
]


class _Capture(io.StringIO):
    """redirect_stdout 的 StringIO 没有 reconfigure；补一个空实现。"""

    def reconfigure(self, **kwargs):
        return None


def _by_id(payload):
    return {step['id']: step for step in payload['steps']}


class PipelineStepResultTests(unittest.TestCase):
    DATE = '2026-12-26'

    def run_pipeline(self, extra_args=(), step_statuses=None, *, date=None,
                     preexisting_html=None, images_files=0, config=None,
                     env_extra=None, vault_source=False, patch_vault_root=False):
        """在临时目录里跑一次 pipeline.main()，返回 (payload, calls, tmp_path, exc)。"""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        out = base / 'out'
        day_dir = out / 'biz-daily' / (date or self.DATE)
        day_dir.mkdir(parents=True, exist_ok=True)
        if preexisting_html is not None:
            (day_dir / 'index.html').write_text(preexisting_html, encoding='utf-8')
        if images_files:
            images = day_dir / 'images'
            images.mkdir(parents=True, exist_ok=True)
            for i in range(images_files):
                (images / ('%d.jpg' % i)).write_bytes(b'x' * 4)
        if vault_source:
            source_day = out / 'biz-daily' / (date or self.DATE)
            (source_day / 'A.md').write_text('# A\n', encoding='utf-8')
        config_path = base / 'config.json'
        config_path.write_text(json.dumps(config or {}), encoding='utf-8')
        result_file = base / 'pipeline-result.json'
        statuses = dict(step_statuses or {})
        calls = []

        id_for_name = {name: sid for sid, name in pipeline.PIPELINE_STEPS}

        def fake_run_step(name, args):
            calls.append((name, list(args)))
            sid = id_for_name.get(name, name)
            raw = statuses.get(sid, 'ok')
            if raw == 'ok':
                return pipeline.StepResult(name, 'ok', 0)
            exit_code = raw if isinstance(raw, int) else statuses.get(sid + ':exit', 1)
            return pipeline.StepResult(name, 'failed', exit_code)

        argv = ['pipeline.py', '--date', date or self.DATE, '--engine', 'local'] + list(extra_args)
        env = dict(os.environ)
        env['WEFLOW_PIPELINE_RESULT_FILE'] = str(result_file)
        env.pop('DEEPSEEK_API_KEY', None)
        if env_extra:
            env.update(env_extra)
        if env_extra and env_extra.get('WEFLOW_PIPELINE_RESULT_FILE') == '':
            env.pop('WEFLOW_PIPELINE_RESULT_FILE', None)

        exc = None
        stdout, stderr = _Capture(), _Capture()
        patches = [
            patch.object(pipeline, 'run_step', fake_run_step),
            patch.object(sys, 'argv', argv),
            patch.object(_utils, 'CONFIG_PATH', str(config_path)),
            patch.object(_utils, 'output_root', return_value=str(out)),
            patch.dict(os.environ, env, clear=True),
        ]
        if patch_vault_root:
            source_root = (out / 'biz-daily') if vault_source else (base / 'no-such-source')
            patches += [
                patch.object(pipeline, 'SCRIPTS_DIR', str(base / 'pkg' / 'scripts')),
                patch.object(pipeline, 'SOURCE_ROOT', str(source_root)),
            ]
        with redirect_stdout(stdout), redirect_stderr(stderr):
            for p in patches:
                p.start()
            try:
                pipeline.main()
            except SystemExit as e:
                exc = e
            finally:
                for p in reversed(patches):
                    p.stop()
        payload = None
        if result_file.exists():
            payload = json.loads(result_file.read_text(encoding='utf-8'))
        return payload, calls, base, exc, stdout.getvalue(), stderr.getvalue()

    # ── 核心场景 ─────────────────────────────────────────────
    def test_classify_and_html_failed_with_old_html_present_are_not_ok(self):
        """D2 验收主场景：主步骤成功、分类失败、Wiki 未请求、HTML 失败、旧 HTML 还在。"""
        payload, calls, base, exc, _out, _err = self.run_pipeline(
            step_statuses={
                'classify_daily': 1,
                'generate_html': 2,
            },
            preexisting_html='<html>上一次的旧阅读器</html>',
        )
        self.assertIsNone(exc, '主步骤成功时进程不因后续步骤失败而中止（沿用旧退出码约定）')
        self.assertIsNotNone(payload, '结果文件必须写出')
        steps = _by_id(payload)
        self.assertEqual(list(steps), STEP_IDS, '步骤顺序与 id 稳定')
        self.assertEqual(steps['biz_daily']['status'], 'ok')
        self.assertEqual(steps['classify_daily']['status'], 'failed')
        self.assertEqual(steps['classify_daily']['exitCode'], 1)
        self.assertEqual(steps['wiki_compile']['status'], 'not_requested')
        self.assertEqual(steps['vault_sync']['status'], 'not_requested')
        self.assertEqual(steps['generate_html']['status'], 'failed')
        self.assertEqual(steps['generate_html']['exitCode'], 2)
        self.assertEqual(steps['generate_ai_report']['status'], 'ok')
        self.assertEqual(payload['failedSteps'], ['classify_daily', 'generate_html'])
        self.assertFalse(payload['success'], '有步骤失败时 success 不能为真')
        self.assertEqual(payload['exitCode'], 0, '进程退出码保持旧约定：主步骤成功即 0')
        self.assertIsNone(payload['error'])
        # 旧 HTML 仍在目录里，但结果明确记这次 generate_html 失败——不能拿旧产物当成功凭据
        old_html = base / 'out' / 'biz-daily' / self.DATE / 'index.html'
        self.assertTrue(old_html.exists())
        self.assertEqual(old_html.read_text(encoding='utf-8'), '<html>上一次的旧阅读器</html>')
        self.assertNotIn('wiki compile — 概念编译', [name for name, _ in calls],
                         '未请求的步骤不该被调用')
        self.assertIn('generate_html', [name for name, _ in calls])

    def test_all_requested_steps_ok_with_vault_and_wiki(self):
        payload, _calls, base, exc, _out, _err = self.run_pipeline(
            ['--with-vault', '--with-wiki'],
            images_files=1,
            vault_source=True,
            patch_vault_root=True,
        )
        self.assertIsNone(exc)
        self.assertTrue(payload['success'])
        self.assertEqual(payload['exitCode'], 0)
        self.assertEqual(payload['failedSteps'], [])
        steps = _by_id(payload)
        for step_id in STEP_IDS:
            self.assertEqual(steps[step_id]['status'], 'ok', step_id)
        self.assertEqual(steps['vault_sync']['files'], 1)
        self.assertFalse(steps['vault_sync']['replaced'])
        vault_file = (base / 'pkg' / 'output' / 'wechat-vault' / 'Sources' / 'WeChat'
                      / self.DATE / 'A.md')
        self.assertTrue(vault_file.exists(), 'vault_sync=ok 必须真的复制了文件')
        self.assertEqual(payload['cleanup']['status'], 'ok')
        self.assertEqual(payload['cleanup']['removed'], 1)
        self.assertFalse((base / 'out' / 'biz-daily' / self.DATE / 'images').exists())

    def test_wiki_requested_but_ai_disabled_is_skipped_not_not_requested(self):
        payload, calls, _base, exc, _out, _err = self.run_pipeline(
            ['--with-wiki', '--no-ai'],
        )
        self.assertIsNone(exc)
        self.assertTrue(payload['success'], '被明确跳过的步骤不算失败')
        steps = _by_id(payload)
        self.assertEqual(steps['wiki_compile']['status'], 'skipped')
        self.assertEqual(steps['wiki_compile']['reason'], 'no_ai')
        self.assertEqual(steps['classify_daily']['status'], 'skipped')
        self.assertEqual(steps['classify_daily']['reason'], 'no_ai')
        self.assertEqual(steps['generate_ai_report']['status'], 'skipped')
        self.assertEqual(steps['generate_ai_report']['reason'], 'no_ai')
        self.assertEqual(steps['vault_sync']['status'], 'not_requested')
        self.assertEqual(steps['generate_html']['status'], 'ok')
        self.assertNotIn('wiki compile — 概念编译', [name for name, _ in calls])

    def test_skip_flags_are_skipped_with_reason(self):
        payload, _calls, _base, exc, _out, _err = self.run_pipeline(
            ['--skip-classify', '--skip-html', '--skip-ai-report'],
            config={'dailyKeepImages': 'false'},
        )
        self.assertIsNone(exc)
        self.assertTrue(payload['success'])
        steps = _by_id(payload)
        self.assertEqual(steps['classify_daily'], {
            'id': 'classify_daily', 'name': 'classify_daily — 后处理',
            'status': 'skipped', 'reason': '--skip-classify',
        })
        self.assertEqual(steps['generate_html']['status'], 'skipped')
        self.assertEqual(steps['generate_html']['reason'], '--skip-html')
        self.assertEqual(steps['generate_ai_report']['status'], 'skipped')
        self.assertEqual(steps['generate_ai_report']['reason'], '--skip-ai-report')

    def test_vault_missing_source_is_skipped_not_ok(self):
        payload, _calls, _base, exc, _out, _err = self.run_pipeline(
            ['--with-vault'], vault_source=False, patch_vault_root=True,
        )
        self.assertIsNone(exc)
        steps = _by_id(payload)
        self.assertEqual(steps['vault_sync']['status'], 'skipped')
        self.assertEqual(steps['vault_sync']['reason'], 'source_missing')
        self.assertTrue(payload['success'], '跳过不是失败')

    def test_keep_images_marks_cleanup_skipped(self):
        payload, _calls, _base, exc, _out, _err = self.run_pipeline(
            ['--keep-images'], images_files=2,
        )
        self.assertIsNone(exc)
        self.assertEqual(payload['cleanup']['status'], 'skipped')
        self.assertEqual(payload['cleanup']['reason'], 'keep_images')
        self.assertTrue(payload['cleanup']['kept'])

    # ── 主步骤失败 / 提前退出 ────────────────────────────────
    def test_biz_daily_failure_exits_1_and_records_failed_plus_skipped(self):
        payload, calls, _base, exc, out, _err = self.run_pipeline(
            step_statuses={'biz_daily': 7},
        )
        self.assertIsInstance(exc, SystemExit)
        self.assertEqual(exc.code, 1)
        steps = _by_id(payload)
        self.assertEqual(steps['biz_daily']['status'], 'failed')
        self.assertEqual(steps['biz_daily']['exitCode'], 7)
        self.assertEqual(steps['classify_daily']['status'], 'skipped')
        self.assertEqual(steps['classify_daily']['reason'], 'aborted_before_step')
        self.assertEqual(steps['generate_html']['status'], 'skipped')
        self.assertEqual(steps['generate_html']['reason'], 'aborted_before_step')
        self.assertEqual(steps['enrich_backlinks']['status'], 'skipped')
        self.assertEqual(steps['create_reading_notes']['status'], 'skipped')
        self.assertEqual(steps['generate_ai_report']['status'], 'skipped')
        self.assertEqual(steps['wiki_compile']['status'], 'not_requested')
        self.assertEqual(steps['vault_sync']['status'], 'not_requested')
        self.assertFalse(payload['success'])
        self.assertEqual(payload['exitCode'], 1)
        self.assertEqual(payload['error'], 'MAIN_STEP_FAILED')
        self.assertEqual(payload['failedSteps'], ['biz_daily'])
        self.assertEqual([name for name, _ in calls], ['biz_daily — 抓取+摘要'])

    def test_date_and_yesterday_conflict_writes_result_before_exit(self):
        payload, calls, _base, exc, _out, _err = self.run_pipeline(['--yesterday'])
        self.assertIsInstance(exc, SystemExit)
        self.assertEqual(exc.code, 1)
        self.assertEqual(calls, [])
        self.assertEqual(payload['error'], 'INVALID_ARGUMENT')
        self.assertEqual(payload['exitCode'], 1)
        self.assertFalse(payload['success'])
        self.assertTrue(all(step['status'] == 'not_requested' for step in payload['steps']))

    def test_missing_key_early_exit_writes_result(self):
        payload, calls, _base, exc, _out, _err = self.run_pipeline(
            ['--engine', 'deepseek'],
        )
        # run_pipeline 的环境里没有 DEEPSEEK_API_KEY，且配置为空，所以必然缺 key
        self.assertIsInstance(exc, SystemExit)
        self.assertEqual(exc.code, 1)
        self.assertEqual(calls, [])
        self.assertIsNotNone(payload)
        self.assertEqual(payload['error'], 'AI_KEY_REQUIRED')
        self.assertEqual(payload['exitCode'], 1)
        self.assertFalse(payload['success'])
        steps = _by_id(payload)
        self.assertNotIn('ok', {step['status'] for step in steps.values()})
        self.assertEqual(steps['biz_daily']['status'], 'skipped')
        self.assertEqual(steps['biz_daily']['reason'], 'aborted_before_step')

    def test_invalid_argument_exit_code_2_still_writes_result(self):
        payload, calls, _base, exc, _out, _err = self.run_pipeline(['--no-such-option'])
        self.assertIsInstance(exc, SystemExit)
        self.assertEqual(exc.code, 2)
        self.assertEqual(calls, [])
        self.assertEqual(payload['error'], 'INVALID_ARGUMENT')
        self.assertEqual(payload['exitCode'], 2)
        self.assertFalse(payload['success'])

    def test_no_env_writes_no_result_file_and_keeps_human_flow(self):
        payload, calls, base, exc, out, _err = self.run_pipeline(
            env_extra={'WEFLOW_PIPELINE_RESULT_FILE': ''},
            step_statuses={'generate_html': 3},
        )
        self.assertIsNone(exc)
        self.assertIsNone(payload)
        self.assertEqual(len(calls), 6, 'biz/classify/html/enrich/notes/ai-report 都照旧执行')
        self.assertIn('流水线完成！', out, '未设置环境变量时照旧跑完并输出原有结束日志')
        self.assertFalse((base / 'pipeline-result.json').exists())


class RunStepResultTests(unittest.TestCase):
    """run_step 返回 StepResult，同时保留 bool 语义与原有日志文案。"""

    def test_success_and_failure_truthiness(self):
        ok = pipeline.StepResult('s', 'ok', 0)
        bad = pipeline.StepResult('s', 'failed', 3)
        self.assertTrue(ok)
        self.assertTrue(ok.ok)
        self.assertFalse(bad)
        self.assertFalse(bad.ok)

    def test_run_step_uses_subprocess_returncode(self):
        captured = {}

        def fake_run(cmd, **kwargs):
            captured['cmd'] = cmd
            captured['kwargs'] = kwargs
            return SimpleNamespace(returncode=0)

        buf = _Capture()
        with redirect_stdout(buf), patch.object(pipeline.subprocess, 'run', fake_run):
            result = pipeline.run_step('示例步骤', ['x.py', '--flag'])
        self.assertIsInstance(result, pipeline.StepResult)
        self.assertEqual(result.status, 'ok')
        self.assertEqual(result.exit_code, 0)
        self.assertTrue(result)
        self.assertEqual(captured['cmd'][0], pipeline.PYTHON)
        self.assertEqual(captured['cmd'][1:], ['-u', 'x.py', '--flag'])
        self.assertIn('Step: 示例步骤', buf.getvalue())

        def failing_run(cmd, **kwargs):
            return SimpleNamespace(returncode=4)

        buf = _Capture()
        with redirect_stdout(buf), patch.object(pipeline.subprocess, 'run', failing_run):
            result = pipeline.run_step('示例步骤', ['x.py'])
        self.assertEqual(result.status, 'failed')
        self.assertEqual(result.exit_code, 4)
        self.assertFalse(result)
        self.assertIn('[FAIL] 示例步骤 失败 (exit=4)', buf.getvalue())

    def test_run_step_launch_failure_is_failed_not_exception(self):
        def boom(cmd, **kwargs):
            raise OSError('synthetic launch failure')

        buf = _Capture()
        with redirect_stdout(buf), patch.object(pipeline.subprocess, 'run', boom):
            result = pipeline.run_step('示例步骤', ['x.py'])
        self.assertEqual(result.status, 'failed')
        self.assertEqual(result.reason, 'launch_failed')
        self.assertFalse(result)
        self.assertIn('无法启动', buf.getvalue())

    def test_reporter_is_atomic_and_utf8(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / 'sub' / 'result.json'
            reporter = pipeline.PipelineReporter(str(target))
            reporter.date = '2026-12-26'
            reporter.expect('biz_daily')
            reporter.record('biz_daily', pipeline.StepResult('biz_daily', 'ok', 0))
            payload = reporter.finish(exit_code=0)
            self.assertEqual(payload['steps'][0]['status'], 'ok')
            self.assertTrue(target.exists())
            self.assertFalse((Path(tmp) / 'sub' / 'result.json.tmp').exists(),
                             '写完要替换掉临时文件')
            parsed = json.loads(target.read_text(encoding='utf-8'))
            self.assertEqual(parsed['steps'][0]['id'], 'biz_daily')
            self.assertEqual(parsed['date'], '2026-12-26')


if __name__ == '__main__':
    unittest.main()
