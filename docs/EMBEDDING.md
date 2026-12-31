# 把 weflow-cli 嵌进你的程序

> 面向"想在自己的应用里用微信数据"的工程。本文只讲**怎么嵌得不痛**，数据与隐私边界见
> [DATA_CONTRACT.md](./DATA_CONTRACT.md) 与 [SECURITY.md](../SECURITY.md)。

## 结论先给

**用子进程调 `weflow-cli <command> --json`。** 这是唯一有契约、升级不折腾的方式。

```python
import json, subprocess

def export_messages(talker: str, out: str):
    p = subprocess.run(
        ["weflow-cli", "export", talker, "json", "--contract", "weflow-v1", "--output", out],
        capture_output=True, text=True,
    )
    if p.returncode != 0:
        # 0 成功 / 1 运行时失败 / 2 没跑（缺前置条件）—— 三种处理方式不同，见 DOWNSTREAM.md §4
        err = json.loads(p.stdout.strip().splitlines()[-1])
        raise RuntimeError(f"{err.get('code')}: {err.get('error')}")
    return out
```

为什么不起进程内库：我们没有承诺过 JavaScript/Python 的库 API，`dist/` 是 CLI 产物，不是 SDK。
把它当子进程，你的进程边界就是我们的契约边界。

## 如果你已经直接调 `scripts/*.py`

这在现实里发生过（下游把脚本连同 `package.json` 一起拷进自己的组件目录）。代价与做法：

| 事实 | 后果 |
| --- | --- |
| 脚本参数是内部实现，重构会改（1.28.0 就把 `sns` 的媒体逻辑拆成了 `scripts/sns_media.py`） | 你的调用点会随版本失效 |
| 脚本依赖本机 Python ≥ 3.11（3.12 为推荐；3.13 已测 Windows 原生依赖；3.10 不再支持）与 `requirements.txt` | 你得自己管这份依赖 |
| 输出格式没有逐版本的契约 | 解析器要跟着改 |

**建议的迁移路径**（按成本从低到高）：

1. 把调用点换成 `weflow-cli <command> --json`（`export` / `messages` / `sns timeline` / `sns media` 都有 JSON）；
2. 暂时换不了：**钉死 npm 版本**（`"weflow-cli": "1.28.0"`），升级前读
   [UPGRADING.md](./UPGRADING.md)，并把脚本路径集中到一个适配层里，别散在代码各处；
3. 你需要稳定的一等接口：开 issue 说明用途。我们会考虑把它升成命令（带 `schema`），而不是让你长期贴脚本。

## 如果已经拷了脚本：更新时必须带走 10 个文件（不是 2 个）

2026-12-08 调研发现 `WeChatAgent` / `WeChatAgent-MI` / `WhaleStart` 都在自己的
`components/weflow-cli/scripts/` 里只放了 **`nt_decrypt.py` + `nt_common.py`** 的旧快照。
那份快照能用，因为它来自 1.21 时代；**现在的 `nt_decrypt.py` 还依赖另外四个本地模块**，
只拷两个会直接 `ImportError`：

```
scripts/nt_decrypt.py        # 入口
scripts/nt_common.py         # 分片发现 / 密钥派生 / 列探测
scripts/_cli.py              # 统一 JSON 信封（emit）
scripts/_utils.py            # 配置读取等公共件
scripts/database_cache.py    # 只读打开数据库的缓存层
scripts/key_cache.py         # 密钥缓存
scripts/common/__init__.py   # 公共子包（WP4：_utils 的纯函数簇搬到这里）
scripts/common/formatting.py # 文本/知识卡片格式化
scripts/common/paths.py      # 概念目录/线路与输出根
scripts/common/io_atomic.py  # frontmatter 原子写与解析
```


> 子目录结构要**原样**保留（`scripts/common/formatting.py` 不能拍平成 `scripts/formatting.py`），
> 否则 `_utils` 的 `from common.formatting import …` 仍然 ImportError。

这份清单的机器可读版本在 `weflow-cli capabilities --json` 的
`compatibility.embedding.vendoredScripts`；`test/vendored_scripts_test.py` 会对着
`nt_decrypt.py` 的**真实 import 闭包**校验它 —— 我们加一条本地 import 而没同步清单时，测试会红。

除这 10 个文件外还需要（**不在仓库里，随机器**）：

- Python ≥ 3.11（3.12 为推荐；3.13 已测 Windows 原生依赖；3.10 不再支持）
- `pip install -r requirements-lock-win.txt`（Windows；Linux/macOS 换 `requirements-lock-linux.txt` / `requirements-lock-macos.txt`；`requirements.txt` 是未钉版本的总表。`sqlcipher3` 必须；`zstandard` 用于压缩消息、`pymem` 只给内存扫描用）

**代价说明（诚实版）**：拷快照意味着你**不会**自动拿到后续修复（例如 4.2.x 的密钥派生、
引用回复截断、朋友圈解析）。旧快照在 4.2.x 上多半已经读不出库。所以推荐顺序仍是
**子进程 + `--json`** > MCP > 拷脚本；真要拷，请在 `LICENSES.md` 里记下对应的 `weflow-cli` 版本号，
并在升级时按上面 10 个文件整体替换。

## 三种嵌入形态对照

| 形态 | 进程开销 | 稳定性 | 适合 |
| --- | --- | --- | --- |
| 子进程 + `--json` | 每次 ~1s（Node 启动） | **契约保证** | 默认选择 |
| MCP server | 常驻 | 工具表稳定，只读子集 | AI 客户端 |
| 拷脚本进自己仓库 | 无 | 无承诺 | 只在零开销硬需求下 |

## 四个容易踩的坑

1. **配置目录是共享的**：`weflow-cli` 读写 `~/.weflow-cli/config.json`。如果你的应用要隔离配置
   （例如多账号测试），用环境变量把 `HOME`/`USERPROFILE` 指到临时目录，而不是复制配置文件。
2. **不要并发跑 `init` / `sns capture-key`**：它们会写同一份配置。读命令（`sessions` / `messages` /
   `sns *`）可以并发，写命令请串行。
3. **Python 子进程别用 `text=True`**：Windows 上它按 GBK 解码，而 CLI 输出 UTF-8，reader 线程会
   `UnicodeDecodeError`，`proc.stdout` 直接变成 `None`（本机实测踩过）。用
   `capture_output=True, encoding='utf-8', errors='replace'`。
4. **`--json` 的输出是多行美化过的 JSON**，不是一行：先 `json.loads(整个 stdout)`，失败再截
   `{`…`}` 那一段。按"最后一行"解析会在第一行 `{` 之后就断。

两个可直接抄的骨架见 [`examples/downstream/`](../examples/downstream/)。
