# 可选 Rust 加速：`rust/weflow-core`（词云）

2026-12-25 的 swarm 调研 + 实测后，**只把年度报告的词云分词/过滤**作为第一个局部 Rust 重写；
其他 Python 路径保留，二进制不存在/失败/超时自动回退 Python，报告不会因 Rust 失败而失败。

## 为什么只做这一块

本机只读 profiling（`_tools/swarm-profile/RESULT.md`，不属于仓库）与真实样本对比：

| 路径 | 现状 | 结论 |
| --- | --- | --- |
| 年度报告热运行 | 约 9.08s；其中文章统计 4.48s（58k 小文件 IO，49%）、聊天统计 4.03s（44%） | 看真实占比，不凭总时长 |
| 词云段（`jieba.lcut` + 过滤） | 2.62s + 0.77s ≈ 3.39s（热运行的 37%） | **纯 Python CPU，适合 Rust** |
| `msg_index` 全量建索引 | 11.4–14s：`tokenize` 4.52s + `extract_text` 1.55s 纯 Python；SQLite 写入 3.77s 是 C 层 | 下一个候选（本次未改） |
| 文章元数据扫描 / 语义关键词回退 | 4.5s / 6.3–7.3s；IO 下限 2.3–2.9s，58k 次 open 是硬成本 | **先做缓存/索引，不要逐行翻成 Rust** |
| `nt_decrypt` 查询层 | `get_sessions` 0.25s/次，全表 `SCAN + TEMP B-TREE`（缺 `create_time` 索引）；CLI 一次命令重复 spawn 2–3 次 Python | **先改 SQL/索引/重复探测，不是先 Rust** |
| decode/zstd、emoji、广告预扫、FTS 查询 | 0.18–0.28s / 0.035s / ~0.06s（省 6.9s）/ <1ms | 不值得 Rust；广告预扫保留 |

本地原型（`_tools/swarm-rust/`，非仓库；5 次干净重复）对同一份 2026 文本语料（48,769 行）：
Python 2.199s → Rust 0.246s 中位数（**8.95×**；词云阶段 10.83×，冷启动 7.18×）；
4 个 sha256 与全词表 25,747 词逐项 0 差异（生产版带同一套 ASCII shim + `c++`/`c#` 例外）。
接入后本机 3 对交替实测（同一实时数据，`--format json --skip-ai`）年度墙钟中位
**7.04s → 5.78s**（约省 1.26s / 18%，加速 1.22×；单次曾 8.81s → 6.46s）；
同一数据下 `word_cloud` 的集合/计数与 Python 路径一致；Rust 并列词按字典序、Python 按首次出现，**并列词的顺序可能不同**（本机 2026 实测 Top24 顺序也一致）。整篇报告受 58k 文章 IO 限制，端到端约 1.2×；单独的文本/词云统计入口收益接近 9–11×。

## 构建与使用

需要 Rust 工具链；二进制约 2 MB，**不提交、不打进 npm 包**（`.gitignore` 已忽略 `rust/**/target/`）。

```bash
cd rust/weflow-core
cargo build --release
# 产物: rust/weflow-core/target/release/weflow-core(.exe)
```

Python 自动查找顺序：

1. 环境变量 `WEFLOW_CORE_BIN`（或 `WEFLOW_RUST_CORE`）
2. `rust/weflow-core/target/release/weflow-core(.exe)`（仓库内构建）
3. `~/.weflow-cli/bin/weflow-core(.exe)`

刻意不从 PATH 搜索同名程序（避免 PATH 劫持后经 stdin 接收聊天文本）。

Rust 词典来自当前 Python 环境的 `jieba` 包 `dict.txt`（保证与 Python 分词一致）；
`jieba` 未安装或无二进制时自动回退现有 Python `jieba` / `bigram-fallback`。
`--no-word-cloud` 仍直接关闭词云；`--format json` / MCP 不会带二进制或图片 assets。

## 边界与后续

- 本次只重写**词云**；DB 读取、FTS 建索引、导出、取钥仍走原路径。
- 不联网；文本只经 stdin 进入本机子进程，不写 argv/env/log；规则（停用词、噪声、排除联系人名、
  URL/strip 正则）由 Python 传入，避免两份规则漂移。
- 测试：`test/annual_report_test.py::test_rust_wordcloud_optional_parity`（无二进制则 skip），
  逐词比较 Rust 与 Python `_python_word_counts`（含大写 URL、`3.5`/`5%`/`c++`/`c#`/`foo_bar`）；
  本地真实数据 24 项集合/计数一致。
- 许可：`jieba-rs`/`regex`/`serde_json` 为 MIT/Apache-2.0，`dict.txt` 来自 Python `jieba`（MIT）；
  二进制不随 npm 包分发；未来若随包分发需附第三方许可。
- 下一个 Rust 候选是 `msg_index.py` 的 `tokenize` + `extract_text`（全量建索引 11.4s 中约 6s 为纯 Python）；
  但在那之前，非语言优化优先级更高：去掉重复 `getSessions` 探测、消息表 `create_time` 索引、
  文章元数据缓存/索引、FTS 批量写入。
- 参考：`wx-cli-again`（daemon/SQLCipher4/单行 JSON/缓存状态机）与 `wx_db_explorer`
  （纯 Rust 页解密/WAL/只读快照/错误码）的调研见本地 `_tools/swarm-refs/RESULT.md`；
  两项目均为 Apache-2.0，我们只借鉴边界与只读/缓存设计，未复制代码。
