#!/usr/bin/env python3
"""
端到端流水线 — biz_daily → classify_daily → wiki compile → AI report 一键串联。

默认策略：
- AI 推理优先走本地（Ollama/LM Studio/Claude Code 本地服务），不需要 API key
- 如果没有本地服务，再显式指定 --engine deepseek/claude

用法:
  python scripts/pipeline.py                     # 全部步骤，默认走本地推理
  python scripts/pipeline.py --engine deepseek --api-key <key>
  python scripts/pipeline.py --engine claude --api-key <key>
  python scripts/pipeline.py --date 2026-06-09 --skip-classify
"""
import sys, os, subprocess, time, shutil, json
from datetime import datetime, timedelta
from pathlib import Path

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
SOURCE_ROOT = 'output/biz-daily'
PYTHON = sys.executable

# 私有内部通道（不是公开参数）：Node 包装把结果文件路径放进环境变量，脚本结束时写入
# 每个步骤的真实状态，父进程不必解析中文日志（docs/02-next.md、03-acceptance D2）。
RESULT_ENV = 'WEFLOW_PIPELINE_RESULT_FILE'
STEP_STATUSES = ('ok', 'failed', 'skipped', 'not_requested')
#: 规范步骤顺序与稳定 id（id 是私有协议的一部分，改名要同步 Node 包装）。
PIPELINE_STEPS = (
    ('biz_daily', 'biz_daily — 抓取+摘要'),
    ('classify_daily', 'classify_daily — 后处理'),
    ('vault_sync', 'vault sync — Vault 同步'),
    ('wiki_compile', 'wiki compile — 概念编译'),
    ('generate_html', 'generate_html'),
    ('enrich_backlinks', 'enrich_backlinks — 双向链接'),
    ('create_reading_notes', 'create_reading_notes — 阅读笔记'),
    ('generate_ai_report', 'generate_ai_report — AI 阅读日报'),
)


class StepResult:
    """run_step 的结果；仍可当 bool 用（True = 成功），兼容旧的 `if not run_step(...)`。"""

    def __init__(self, name: str, status: str, exit_code=None, reason=None):
        self.name = name
        self.status = status
        self.exit_code = exit_code
        self.reason = reason

    @property
    def ok(self) -> bool:
        return self.status == 'ok'

    def __bool__(self) -> bool:
        return self.ok


class PipelineReporter:
    """收集步骤状态，并在结束时原子写一份 JSON（只在给了私有结果文件时写）。"""

    def __init__(self, path=None):
        self.path = path
        self.date = None
        self.error = None
        self.cleanup = None
        self._steps = []
        self._by_id = {}
        for step_id, name in PIPELINE_STEPS:
            entry = {'id': step_id, 'name': name, 'status': 'not_requested'}
            self._steps.append(entry)
            self._by_id[step_id] = entry

    def expect(self, *step_ids):
        """计划内、稍后会真的执行的步骤先标成内部 pending。"""
        for step_id in step_ids:
            self._by_id[step_id]['status'] = 'pending'

    def set(self, step_id, status, **details):
        if status not in STEP_STATUSES:
            raise ValueError('invalid step status: %r' % (status,))
        entry = self._by_id[step_id]
        for key in list(entry):
            if key not in ('id', 'name'):
                del entry[key]
        entry['status'] = status
        for key, value in details.items():
            if value is not None:
                entry[key] = value

    def skip(self, step_id, reason, **details):
        self.set(step_id, 'skipped', reason=reason, **details)

    def record(self, step_id, result):
        """记录 run_step 的结果；测试替身返回 bool 时也兼容。"""
        if isinstance(result, StepResult):
            extra = {}
            if result.exit_code is not None:
                extra['exitCode'] = int(result.exit_code)
            if result.reason:
                extra['reason'] = result.reason
            self.set(step_id, result.status, **extra)
        else:
            self.set(step_id, 'ok' if result else 'failed')

    def finish(self, exit_code=0, abort_reason=None):
        """补齐未执行步骤，写结果文件。写失败不影响流水线本身。"""
        for entry in self._steps:
            if entry['status'] == 'pending':
                entry['status'] = 'skipped'
                entry['reason'] = abort_reason or 'not_run'
        failed = [e['id'] for e in self._steps if e['status'] == 'failed']
        cleanup_failed = bool(self.cleanup and self.cleanup.get('status') == 'failed')
        success = int(exit_code or 0) == 0 and not failed and not cleanup_failed
        payload = {
            'action': 'pipeline.run',
            'success': success,
            'exitCode': int(exit_code or 0),
            'date': self.date,
            'error': self.error,
            'failedSteps': failed,
            'steps': self._steps,
        }
        if self.cleanup is not None:
            payload['cleanup'] = self.cleanup
        if not self.path:
            return payload
        try:
            target = Path(self.path)
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp = target.with_name(target.name + '.tmp')
            tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            os.replace(str(tmp), str(target))
        except Exception as exc:
            print('[WARN] 无法写入流水线结果文件（%s）' % type(exc).__name__, file=sys.stderr)
        return payload


def run_step(name: str, args: list[str]):
    """运行一个步骤，返回 StepResult（bool 语义保持：成功为真）。"""
    print(f'\n{"="*50}')
    print(f'  Step: {name}')
    print(f'{"="*50}')
    try:
        result = subprocess.run([PYTHON, '-u'] + args, cwd=os.path.dirname(SCRIPTS_DIR))
    except OSError as exc:
        print(f'\n[FAIL] {name} 无法启动（{type(exc).__name__}）')
        return StepResult(name, 'failed', reason='launch_failed')
    if result.returncode != 0:
        print(f'\n[FAIL] {name} 失败 (exit={result.returncode})')
        return StepResult(name, 'failed', result.returncode)
    return StepResult(name, 'ok', 0)


def _plan_steps(reporter: PipelineReporter, args) -> None:
    """按参数/配置确定各步骤的初始状态：未请求 / 已跳过 / 待执行。"""
    reporter.expect('biz_daily', 'enrich_backlinks', 'create_reading_notes')
    if not args.skip_classify and not args.no_ai:
        reporter.expect('classify_daily')
    else:
        reporter.skip('classify_daily', '--skip-classify' if args.skip_classify else 'no_ai')
    if args.with_vault:
        reporter.expect('vault_sync')
    # wiki_compile 默认不请求（保持 not_requested）；显式请求但关闭 AI 时只能跳过。
    if args.with_wiki and args.no_ai:
        reporter.skip('wiki_compile', 'no_ai')
    elif args.with_wiki:
        reporter.expect('wiki_compile')
    if args.skip_html:
        reporter.skip('generate_html', '--skip-html')
    else:
        reporter.expect('generate_html')
    if not args.skip_ai_report and not args.no_ai:
        reporter.expect('generate_ai_report')
    else:
        reporter.skip('generate_ai_report', '--skip-ai-report' if args.skip_ai_report else 'no_ai')


def main():
    reporter = PipelineReporter((os.environ.get(RESULT_ENV) or '').strip() or None)
    try:
        _pipeline_main(reporter)
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else (0 if exc.code is None else 1)
        if code:
            if reporter.error is None:
                reporter.error = 'INVALID_ARGUMENT' if code == 2 else 'PIPELINE_FAILED'
            reporter.finish(exit_code=code, abort_reason='aborted_before_step')
        else:
            reporter.finish(exit_code=0)
        raise
    except BaseException:
        if reporter.error is None:
            reporter.error = 'PIPELINE_EXCEPTION'
        reporter.finish(exit_code=1, abort_reason='aborted_after_exception')
        raise
    else:
        reporter.finish(exit_code=0)


def _pipeline_main(reporter: PipelineReporter):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    import argparse
    parser = argparse.ArgumentParser(description='端到端公众号日报流水线')
    parser.add_argument('--api-key', help='DeepSeek API key（也可通过环境变量 DEEPSEEK_API_KEY 或 ~/.weflow-cli/config.json 提供）')
    parser.add_argument('--engine', default='deepseek',
                        help='AI 引擎: deepseek(默认) / claude / ollama / local')
    parser.add_argument('--date', help='日期 YYYY-MM-DD')
    parser.add_argument('--yesterday', action='store_true',
                        help='跑**昨天**（等价于 --date 昨天）。给计划任务用的：公众号发到 24:00 才停，'
                             '当晚跑的那一天永远不全；而"跑昨天"与时刻无关 —— 机器当时在睡觉、'
                             '起来补跑，结果完全相同（见 OPERATIONS「让它每天自己跑」）')
    parser.add_argument('--interest', default='AI', help='兴趣主题（默认 AI）')
    parser.add_argument('--wiki-limit', type=int, default=20, help='概念编译数量（默认 20）')
    parser.add_argument('--skip-classify', action='store_true', help='跳过后处理')
    parser.add_argument('--deep', action='store_true',
                        help='让 classify_daily 做深度解析 + 行动建议（**默认不做**）。\n'
                             '每一步都要把正文本再喂一次云端模型：168 篇串行约 40 分钟，'
                             '产出只有 AI/学术 两栏会看。想要细看的那天显式加它。')
    parser.add_argument('--with-wiki', action='store_true',
                        help='把概念页写进 Obsidian Vault。**默认不做** —— Obsidian 自带的图谱\n'
                             '视图是实时的，写一次 vault 图谱就重画一次，所以只有你明确要它重建时才写')
    parser.add_argument('--with-vault', action='store_true',
                        help='把当天的内容副本同步进 Obsidian Vault（Sources/WeChat/<日期>/）。**默认不做**')
    parser.add_argument('--skip-html', action='store_true', help='跳过 HTML 生成')
    parser.add_argument('--keep-images', action='store_true',
                        help='保留当天原图以便离线阅读。默认清理原图，保留已生成的列表小图。等价配置 dailyKeepImages=true')
    parser.add_argument('--skip-images', action='store_true',
                        help='跳过正文图片下载。无缓存时列表为纯文字，打开文章仍可能按需联网。等价配置 dailySkipImages=true')
    parser.add_argument('--skip-ai-report', action='store_true', help='跳过 AI 深度阅读报告')
    parser.add_argument('--no-ai', action='store_true', help='关闭所有 AI 调用，但保留抓取和本地输出')
    parser.add_argument('--no-summary', action='store_true',
                        help='biz_daily 只做判断不做生成（不调 LLM 写摘要/标签/简报，'
                             '主题与相关度仍由 Jev 判断），因此**不需要 DeepSeek key**。'
                             '注意：下游步骤（行动建议/概念编译/AI 报告）仍会用 LLM，'
                             '要全关请再加 --skip-classify --skip-ai-report')
    parser.add_argument('--ai-report-range', type=int, default=1, help='AI 报告覆盖最近 N 天（默认 1=仅当天）')
    parser.add_argument('--prefetch-bodies', nargs='?', type=int, const=8, default=8, metavar='N',
                        help='只转发给 biz_daily：Phase 1 之前先并发把这一天的正文抓进缓存'
                             '（N=并发数，默认 8），让 Phase 1 走缓存命中、不再逐篇 sleep。'
                             '450 篇约 75 分钟 → 秒级；对上游的请求次数不变（见 biz_daily.prefetch_bodies）')
    parser.add_argument('--no-prefetch-bodies', action='store_true',
                        help='关闭并发预取正文（默认开启）')
    parser.add_argument('--source', action='append', default=[], metavar='NAME',
                        help='仅处理指定公众号，可重复或用逗号分隔')
    parser.add_argument('--rss-feed', action='append', default=None, metavar='URL',
                      help='外部 RSS/Atom 订阅源（可重复），原样转发给 biz_daily：'
                           '微信 4.2.0.11 起绝大多数公众号推送不再落库，用标准订阅源补缺口')
    parser.add_argument('--rss-feeds-file', default=None, metavar='PATH',
                        help='订阅源配置文件，原样转发给 biz_daily（默认 output/rss-feeds.json）')
    parser.add_argument('--rss-opml', default=None, metavar='PATH',
                        help='OPML 订阅文件，原样转发给 biz_daily：一次导入几十上百个源')
    parser.add_argument('--articles-json', action='append', default=None, metavar='PATH',
                        help='外部文章 JSON（可重复），原样转发给 biz_daily：'
                             '协议中立入口；Linux/macOS 上不依赖本地密钥也能出日报')
    args = parser.parse_args()

    if args.yesterday:
        if args.date:
            print('[ERROR] --date 与 --yesterday 不能同时给（前者是明确的一天，后者是"昨天"）')
            reporter.error = 'INVALID_ARGUMENT'
            sys.exit(1)
        args.date = (datetime.now() - timedelta(days=1)).strftime('%Y-%m-%d')

    sys.path.insert(0, SCRIPTS_DIR)
    from _utils import load_config, get_api_key
    config = load_config()
    if str(config.get('dailyAiEnabled', 'true')).strip().lower() == 'false':
        args.no_ai = True
    resolved_date = args.date or time.strftime('%Y-%m-%d')
    reporter.date = resolved_date
    _plan_steps(reporter, args)

    # api_key：本地/ollama 引擎不需要；云端需要。
    # `--no-summary` 时 biz_daily 不生成任何文字，所以这一步不需要 key——但**下游步骤
    # 仍需要**，所以只在"下游也全关"时才整段跳过校验，否则照旧检查（免得后面某一步
    # 在跑到一半时才发现没 key）。
    #
    # **只算真的会调 LLM 的那两步**（行动建议、概念编译）：`generate_ai_report.py` 虽然
    # 叫 AI 报告，但一次 LLM 都不调（它读已落盘的概率与判断），把它算进来会让
    # `--no-summary --skip-classify` 仍然索要 DeepSeek key——那正是这条
    # 路要摆脱的东西。
    api_key = args.api_key or ''
    downstream_ai = (not args.skip_classify) or args.with_wiki
    needs_key = args.engine in ('deepseek', 'claude') and not args.no_ai and (
        not args.no_summary or downstream_ai)
    if needs_key and not api_key:
        api_key = os.environ.get('DEEPSEEK_API_KEY', '') or get_api_key(config)
        if not api_key:
            print(f'[ERROR] --engine {args.engine} 需要 API key。请通过 --api-key、'
                  f'环境变量 DEEPSEEK_API_KEY 或 ~/.weflow-cli/config.json 提供')
            reporter.error = 'AI_KEY_REQUIRED'
            sys.exit(1)

    if api_key:
        os.environ['DEEPSEEK_API_KEY'] = api_key

    started = time.time()

    # Step 1: biz_daily
    step1_args = [os.path.join(SCRIPTS_DIR, 'biz_daily.py'), '--engine', args.engine]
    if args.date:
        step1_args += ['--date', args.date]
    for source in args.source:
        step1_args += ['--source', source]
    for feed_url in (args.rss_feed or []):
        step1_args += ['--rss-feed', feed_url]
    if args.rss_feeds_file:
        step1_args += ['--rss-feeds-file', args.rss_feeds_file]
    if args.rss_opml:
        step1_args += ['--rss-opml', args.rss_opml]
    for art_path in (getattr(args, 'articles_json', None) or []):
        step1_args += ['--articles-json', art_path]
    if args.no_ai:
        step1_args += ['--no-ai']
    if getattr(args, 'skip_images', False):
        step1_args += ['--skip-images']
    if args.no_summary and not args.no_ai:
        # 只对 biz_daily 转发：它跳过摘要/简报的生成，判断仍走 Jev。
        step1_args += ['--no-summary']
        if downstream_ai:
            print('  [提示] --no-summary 只关掉本步骤的 LLM 生成；下游仍会调 LLM 的步骤：'
                  '%s。要全关请补上对应 --skip-*'
                  % '、'.join(n for n, skipped in (('classify_daily（行动建议）', args.skip_classify),
                                                   ('compile_wiki（概念编译）', not args.with_wiki))
                              if not skipped))
    if getattr(args, 'no_prefetch_bodies', False):
        # 显式关闭：默认是开启的，这里把它压回 0
        args.prefetch_bodies = 0
    if args.prefetch_bodies:
        # 原样转发：`--prefetch-bodies` 不带数字时 biz_daily 用自己的默认并发数，
        # 所以这里不加数字（免得两处默认值各写一份、迟早漂移）。
        step1_args += ['--prefetch-bodies']
        if args.prefetch_bodies != 8:            # 显式给了数字才转发数字
            step1_args += [str(args.prefetch_bodies)]
    step1_result = run_step('biz_daily — 抓取+摘要', step1_args)
    reporter.record('biz_daily', step1_result)
    if not step1_result:
        reporter.error = 'MAIN_STEP_FAILED'
        sys.exit(1)

    # Step 2: classify_daily（可选）
    if not args.skip_classify and not args.no_ai:
        step2_args = [
            os.path.join(SCRIPTS_DIR, 'classify_daily.py'),
            '--engine', args.engine,
        ]
        step2_args += ['--interest', args.interest]
        if args.deep:
            step2_args += ['--deep']
        if args.date:
            step2_args.insert(1, args.date)
        step2_result = run_step('classify_daily — 后处理', step2_args)
        reporter.record('classify_daily', step2_result)
        if not step2_result:
            print('[WARN] classify_daily 失败，继续后续步骤')

    # Step 3: Vault sync（**默认不做**，见 --help）
    if args.with_vault:
        date_str = resolved_date
        source_dir = os.path.join(SOURCE_ROOT, date_str)
        vault_dir = os.path.join(os.path.dirname(SCRIPTS_DIR), 'output', 'wechat-vault',
                                 'Sources', 'WeChat', date_str)
        if os.path.exists(source_dir):
            replaced = os.path.exists(vault_dir)
            try:
                if replaced:
                    shutil.rmtree(vault_dir)
                shutil.copytree(source_dir, vault_dir)
            except Exception as exc:
                print(f'\n[FAIL] vault sync 失败（{type(exc).__name__}）')
                reporter.set('vault_sync', 'failed', reason='copy_failed')
            else:
                file_count = sum(1 for _ in Path(vault_dir).rglob('*.md'))
                print(f'\n  Vault 同步: {file_count} 个文件 → {vault_dir}')
                reporter.set('vault_sync', 'ok', files=file_count, replaced=replaced)
        else:
            reporter.skip('vault_sync', 'source_missing')

    # Step 4: wiki compile（**默认不做**，见 --help）
    if args.with_wiki and not args.no_ai:
        step3_args = [
            os.path.join(SCRIPTS_DIR, 'compile_wiki.py'),
            '--limit', str(args.wiki_limit),
        ]
        step3_result = run_step('wiki compile — 概念编译', step3_args)
        reporter.record('wiki_compile', step3_result)

    # 默认不写 Vault：**Obsidian 自带的图谱视图是实时的** —— 它盯着 vault 里的文件，文件一变
    # 就重画，所以"内容一更新图谱就重建"只在"自动改 vault"时发生。要它变，显式加那两个开关。
    if not args.with_vault or not args.with_wiki:
        missing = [name for name, on in (('--with-vault（当天内容副本）', args.with_vault),
                                        ('--with-wiki（概念页）', args.with_wiki)) if not on]
        print('\n  Obsidian 那边没有动：%s。要写进去就显式加上 —— 图谱只在你要它重建时才变。'
              % '、'.join(missing))

    # Step 5: HTML 生成（可选）
    if not args.skip_html:
        date_str = resolved_date
        step5_result = run_step('generate_html',
                                [os.path.join(SCRIPTS_DIR, 'generate_html.py'), '--date', date_str])
        reporter.record('generate_html', step5_result)

    # Step 6: 双向链接增强
    date_str = resolved_date
    step6_result = run_step('enrich_backlinks — 双向链接',
                            [os.path.join(SCRIPTS_DIR, 'enrich_backlinks.py'), '--date', date_str])
    reporter.record('enrich_backlinks', step6_result)

    # Step 7: 阅读笔记生成
    step7_result = run_step('create_reading_notes — 阅读笔记',
                            [os.path.join(SCRIPTS_DIR, 'create_reading_notes.py'), '--date', date_str])
    reporter.record('create_reading_notes', step7_result)

    # Step 8: AI 深度阅读报告
    if not args.skip_ai_report and not args.no_ai:
        step8_args = [
            os.path.join(SCRIPTS_DIR, 'generate_ai_report.py'),
            '--engine', args.engine,
            '--range', str(args.ai_report_range),
        ]
        if args.date and args.ai_report_range == 1:
            step8_args += ['--date', args.date]
        step8_result = run_step('generate_ai_report — AI 阅读日报', step8_args)
        reporter.record('generate_ai_report', step8_result)

    elapsed = time.time() - started

    # Step 9: 清理当天的 images/（**默认删**，见 `_utils.keep_daily_images`）。
    # 必须排在 HTML 生成之后：`article.html` 靠 `.image_map.json` 引本地图，
    # 提前删会让它在生成那一刻就指向一堆不存在的文件。
    # 关掉的办法有两个：`--keep-images`，或配置 `dailyKeepImages=true`。
    from _utils import cleanup_day_images, output_root
    day_dir = os.path.join(output_root(), 'biz-daily', date_str)
    try:
        stats = cleanup_day_images(day_dir, cli_flag=getattr(args, 'keep_images', False), config=config)
    except Exception as exc:
        print(f'[FAIL] images cleanup 失败（{type(exc).__name__}）')
        reporter.cleanup = {'status': 'failed', 'reason': 'cleanup_failed'}
    else:
        if stats.get('kept'):
            print('  images/ 已保留（--keep-images 或 dailyKeepImages=true）')
            reporter.cleanup = {'status': 'skipped', 'reason': 'keep_images', 'kept': True}
        elif stats.get('removed'):
            print(f'  images/ 已清理：{stats["removed"]:,} 个文件，释放 {stats["bytes"]/1024/1024:.0f} MB')
            reporter.cleanup = {'status': 'ok', 'removed': int(stats.get('removed') or 0),
                                'bytes': int(stats.get('bytes') or 0)}
        elif stats.get('missing'):
            reporter.cleanup = {'status': 'skipped', 'reason': 'images_missing'}
        else:
            reporter.cleanup = {'status': 'ok', 'removed': int(stats.get('removed') or 0),
                                'bytes': int(stats.get('bytes') or 0)}

    print(f'\n{"="*50}')
    print(f'  流水线完成！耗时 {elapsed/60:.1f} 分钟')
    print(f'{"="*50}')


if __name__ == '__main__':
    main()
