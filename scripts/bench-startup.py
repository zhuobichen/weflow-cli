#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""同机启动耗时基准（WP4 验收；延续 D-257 的 bench-startup.py 口径）。

测什么：
  node -e 0                 对照组（Node 自身启动）
  cli --version             版本快路径（只读 package.json）
  cli --help                完整命令注册表加载（最敏感：WP4 把入口拆成 57 个域文件）
  cli sessions --json       空配置下的完整入口 + 解析 + 早退错误面（应返回 NOT_INITIALIZED）
  import _utils             Python 公共件导入（WP4 把 _utils 的纯函数簇拆到 scripts/common/*）
  promises.py --help        argparse 入口 + _utils 导入的端到端 Python 启动

怎么用：
  python scripts/bench-startup.py                        # 测当前工作树
  python scripts/bench-startup.py --baseline <目录>      # 与一个基线 checkout 交替配对测量（如 git worktree）
  python scripts/bench-startup.py --runs 20 --json
  python scripts/bench-startup.py --root <目录>          # 指到别的 checkout（不传则当前仓库）

口径：
  - 同机、串行、交替配对（当前/基线轮流跑，抵消先后漂移），先做 --warmup 次预热并丢弃
    （第 1 次是冷启动，单独记入「首跑(冷)」；cli.cjs 的编译缓存从第 2 次起生效）；
  - p50 = 中位数，p95 = 最近秩；单位 ms；不写死门槛、不进 CI（机器/杀软差异大）；
  - 每个用例校验退出码与关键输出（sessions --json 期望退出码 1 且 stdout 是一份
    NOT_INITIALIZED JSON），跑不通就报错退出 —— 避免基准在坏掉的命令上测出"很快"。

这是开发者工具：只用标准库，不读写任何微信数据，也不调用模型/网络。
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
sys.stderr.reconfigure(encoding='utf-8', errors='replace')

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which('node') or 'node'
PYTHON = sys.executable


def _p95(values: list[float]) -> float:
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, int(round(0.95 * (len(ordered) - 1)))))
    return ordered[idx]


def _make_env(work_tmp: Path) -> dict[str, str]:
    """隔离的空配置环境：不碰测试者真实的 ~/.weflow-cli 与临时目录。"""
    env = dict(os.environ)
    empty_home = work_tmp / 'home'
    tmp_dir = work_tmp / 'tmp'
    empty_home.mkdir(parents=True, exist_ok=True)
    tmp_dir.mkdir(parents=True, exist_ok=True)
    env.update({
        'HOME': str(empty_home),
        'USERPROFILE': str(empty_home),
        'TEMP': str(tmp_dir),
        'TMP': str(tmp_dir),
        'TMPDIR': str(tmp_dir),
        'WEFLOW_TMPDIR': str(tmp_dir),
        'NO_COLOR': '1',
        'PYTHONIOENCODING': 'utf-8',
    })
    env.pop('WEFLOW_OUTPUT_FORMAT', None)
    return env


def _check_sessions(out: str, rc: int) -> str | None:
    if rc != 1:
        return f'期望退出码 1（未初始化），实际 {rc}'
    try:
        body = json.loads(out)
    except Exception:
        return f'stdout 不是整份 JSON：{out[:80]!r}'
    if body.get('code') != 'NOT_INITIALIZED':
        return f'期望 code=NOT_INITIALIZED，实际 {body.get("code")!r}'
    return None


def _cases() -> list[tuple[str, str, list[str], object]]:
    """(id, 标题, argv, 输出校验)；argv 在 root 下执行。"""
    return [
        ('node_noop', 'node -e 0（对照）', [NODE, '-e', '0'],
         lambda out, rc: None if rc == 0 else f'rc={rc}'),
        ('version', 'cli --version（版本快路径）', [NODE, 'cli.cjs', '--version'],
         lambda out, rc: None if rc == 0 and out.strip() else f'rc={rc} stdout={out[:60]!r}'),
        ('help', 'cli --help（完整命令注册表）', [NODE, 'cli.cjs', '--help'],
         lambda out, rc: None if rc == 0 and 'Commands:' in out else f'rc={rc} len={len(out)}'),
        ('sessions_json', 'cli sessions --json（空配置早退）', [NODE, 'cli.cjs', 'sessions', '--json'],
         _check_sessions),
        ('import_utils', 'python import _utils', [PYTHON, '-c', 'import sys; sys.path.insert(0, "scripts"); import _utils'],
         lambda out, rc: None if rc == 0 else f'rc={rc}'),
        ('promises_help', 'python promises.py --help', [PYTHON, 'scripts/promises.py', '--help'],
         lambda out, rc: None if rc == 0 and 'usage: promises.py' in out else f'rc={rc} stdout={out[:80]!r}'),
    ]


def _run_once(argv: list[str], root: Path, env: dict[str, str], timeout: float) -> tuple[float | None, int | None, str]:
    start = time.perf_counter()
    try:
        proc = subprocess.run(
            argv, cwd=str(root), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=timeout, check=False,
        )
    except subprocess.TimeoutExpired:
        return None, None, ''
    elapsed_ms = (time.perf_counter() - start) * 1000.0
    out = (proc.stdout or b'').decode('utf-8', errors='replace')
    return elapsed_ms, proc.returncode, out


def _warmup_and_validate(argv, root, env, check, timeout, what, warmup: int):
    """预热并校验；返回**首跑**耗时 ms（冷启动，含编译缓存为空时的开销），供报告单独列出。"""
    first = None
    for _ in range(warmup):
        elapsed, rc, out = _run_once(argv, root, env, timeout)
        if elapsed is None:
            raise SystemExit(f'[{what}] 预热超时（>{timeout:g}s）：{" ".join(argv)}')
        problem = check(out, rc)
        if problem:
            raise SystemExit(f'[{what}] 不能作为基准：{problem}（{" ".join(argv)}）')
        if first is None:
            first = elapsed
    return first


def _measure(argv, root, env, timeout, runs: int) -> list[float]:
    times: list[float] = []
    for _ in range(runs):
        elapsed, rc, _out = _run_once(argv, root, env, timeout)
        if elapsed is None:
            raise SystemExit(f'测量超时（>{timeout:g}s）：{" ".join(argv)}')
        times.append(elapsed)
    return times


def _stats(values: list[float]) -> dict[str, float]:
    return {
        'p50': round(statistics.median(values), 1),
        'p95': round(_p95(values), 1),
        'mean': round(statistics.fmean(values), 1),
        'min': round(min(values), 1),
        'max': round(max(values), 1),
    }


def _print_table(result: dict) -> None:
    cur = result['current']
    base = result.get('baseline')
    print(f"weflow-cli 启动耗时基准（n={result['runs']}，warmup={result['warmup']}，单位 ms）")
    print(f"  当前：{cur['root']}  （Node {result['node']} / Python {result['python']}）")
    if base:
        print(f"  基线：{base['root']}")
    print()
    if base:
        print(f"{'用例':<36} {'当前 p50/p95':>15} {'基线 p50/p95':>15} {'p50 变化':>10} {'首跑(冷) 当前/基线':>20}")
        print('-' * 104)
        for case in result['cases']:
            c = case['current']
            b = case['baseline']
            delta = case['delta_p50_pct']
            sign = '+' if delta >= 0 else ''
            firsts = f"{c['first_ms']:.1f}/{b['first_ms']:.1f}"
            print(f"{case['label']:<36} {c['p50']:>7.1f}/{c['p95']:<7.1f} {b['p50']:>7.1f}/{b['p95']:<7.1f} {sign + format(delta, '.1f') + '%':>10} {firsts:>20}")
    else:
        print(f"{'用例':<36} {'p50':>8} {'p95':>8} {'min':>8} {'max':>8} {'首跑(冷)':>10}")
        print('-' * 84)
        for case in result['cases']:
            c = case['current']
            print(f"{case['label']:<36} {c['p50']:>8.1f} {c['p95']:>8.1f} {c['min']:>8.1f} {c['max']:>8.1f} {c['first_ms']:>10.1f}")
    print()
    print('注：仅同机比较有意义；不进 CI 门槛。p95 为最近秩。首跑=空编译缓存下的第一次（冷启动）；')
    print('    cli.cjs 自 1.40.3 起启用 Node 编译缓存，稳态（p50/p95）受益，首跑会略慢于无缓存基线。')


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='同机启动耗时基准（WP4 验收 / D-257 口径）')
    parser.add_argument('--root', default=None, help='要测量的 checkout 目录（默认：本脚本所在仓库）')
    parser.add_argument('--baseline', default=None, help='基线 checkout 目录；给出后与当前交替配对测量并输出变化')
    parser.add_argument('--runs', type=int, default=15, help='每个用例的有效测量次数（默认 15）')
    parser.add_argument('--warmup', type=int, default=2, help='预热次数（丢弃，至少 1；默认 2）')
    parser.add_argument('--timeout', type=float, default=120.0, help='单次子进程超时秒数（默认 120）')
    parser.add_argument('--json', action='store_true', help='输出机器可读 JSON')
    args = parser.parse_args(argv)
    if args.runs < 3:
        parser.error('--runs 至少为 3')
    if args.warmup < 1:
        parser.error('--warmup 至少为 1（第 1 次同时用于校验与冷启动首跑记录）')

    current_root = Path(args.root).resolve() if args.root else ROOT
    baseline_root = Path(args.baseline).resolve() if args.baseline else None
    for label, root in (('当前', current_root), ('基线', baseline_root)):
        if root is None:
            continue
        if not (root / 'cli.cjs').is_file():
            parser.error(f'{label} checkout 里没有 cli.cjs：{root}（先在该目录 npm run build）')

    tmp_base = Path(tempfile.mkdtemp(prefix='weflow-bench-'))
    try:
        env_cur = _make_env(tmp_base / 'current')
        env_base = _make_env(tmp_base / 'baseline') if baseline_root else None

        cases_spec = _cases()
        # 预热 + 基线输出校验（坏命令不进入计时）；同时记录首跑（冷启动）耗时。
        first_runs: dict[str, dict[str, float]] = {}
        for case_id, label, argv_, check in cases_spec:
            first_runs[case_id] = {'current': _warmup_and_validate(
                argv_, current_root, env_cur, check, args.timeout, f'当前/{case_id}：{label}', args.warmup)}
            if baseline_root and env_base is not None:
                first_runs[case_id]['baseline'] = _warmup_and_validate(
                    argv_, baseline_root, env_base, check, args.timeout, f'基线/{case_id}：{label}', args.warmup)

        results = []
        for case_id, label, argv_, _check in cases_spec:
            cur_times: list[float] = []
            base_times: list[float] = []
            # 交替配对：偶数轮先当前后基线，奇数轮反过来，抵消机器状态漂移。
            for round_idx in range(args.runs):
                if baseline_root and env_base is not None:
                    order = ('current', 'baseline') if round_idx % 2 == 0 else ('baseline', 'current')
                    for which in order:
                        if which == 'current':
                            elapsed, _rc, _out = _run_once(argv_, current_root, env_cur, args.timeout)
                            if elapsed is None:
                                raise SystemExit(f'测量超时（>{args.timeout:g}s）：{" ".join(argv_)}')
                            cur_times.append(elapsed)
                        else:
                            elapsed, _rc, _out = _run_once(argv_, baseline_root, env_base, args.timeout)
                            if elapsed is None:
                                raise SystemExit(f'测量超时（>{args.timeout:g}s）：{" ".join(argv_)}')
                            base_times.append(elapsed)
                else:
                    elapsed, _rc, _out = _run_once(argv_, current_root, env_cur, args.timeout)
                    if elapsed is None:
                        raise SystemExit(f'测量超时（>{args.timeout:g}s）：{" ".join(argv_)}')
                    cur_times.append(elapsed)
            cur_stats = _stats(cur_times)
            cur_stats['first_ms'] = round(first_runs[case_id]['current'], 1)
            case = {'id': case_id, 'label': label, 'current': cur_stats}
            if baseline_root:
                base_stats = _stats(base_times)
                base_stats['first_ms'] = round(first_runs[case_id]['baseline'], 1)
                case['baseline'] = base_stats
                case['delta_p50_pct'] = round((cur_stats['p50'] - base_stats['p50']) / base_stats['p50'] * 100.0, 1) if base_stats['p50'] else 0.0
            results.append(case)

        node_version = subprocess.run([NODE, '--version'], capture_output=True, text=True, timeout=30).stdout.strip()
        result = {
            'schema': 'weflow-bench-startup/v1',
            'runs': args.runs,
            'warmup': args.warmup,
            'node': node_version,
            'python': platform.python_version(),
            'platform': platform.platform(),
            'current': {'root': str(current_root)},
            'cases': results,
        }
        if baseline_root:
            result['baseline'] = {'root': str(baseline_root)}
        if args.json:
            # 不走 print 直接手写 JSON 信封：bench 是纯标准库开发者工具，这里是 --json 直出。
            sys.stdout.write(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
        else:
            _print_table(result)
        return 0
    finally:
        shutil.rmtree(tmp_base, ignore_errors=True)


if __name__ == '__main__':
    raise SystemExit(main())
