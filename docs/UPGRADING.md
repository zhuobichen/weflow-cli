# 升级指南（给下游）

> 一句话：**1.x 内升级不会改坏你**——已有的 JSON 字段只增不改；要改会先标 `deprecated` 并保留一个 minor。
> 下面按"从哪个版本升上来"给检查清单和影响表。

## 通用步骤

```bash
npm i -g weflow-cli@latest     # 或项目内：npm i weflow-cli@latest
weflow-cli check --json        # 体检：配置/密钥/数据通道是否还就绪
```

升级后**通常不需要重跑 `init`**：配置键只增不减，旧配置会被读。只有这两种情况要重来：

- 微信客户端大版本变了（4.1 → 4.2 这类），密钥方案可能变 → `weflow-cli init`
- 换账号 / 换数据目录 → `weflow-cli init --account <wxid>`

## 从 1.21.15 升上来（`wechat-bridge` 钉的版本）

跨了 7 个 minor，但**没有破坏性变更**。逐版看哪些和你有关系：

| 版本 | 变更 | 对你有没有影响 |
| --- | --- | --- |
| 1.23.1 | 修好 npm 用户的 MCP 接入（`mcp-config` 生成的配置、`<包目录>` 路径） | 用 MCP 的建议升；配置文件会被重写成正确路径 |
| 1.24.0 | 新增 `export --contract weflow-v1`（`weflow-message/v1`） | **可选**：不传还是老的数组/对象，老代码不用改 |
| 1.27.0 | `capabilities --json` 新增 `platform` 段；macOS 支持 | 只加字段，读现有字段的代码不受影响 |
| 1.27.2 | `dbKeyMap` 改为**合并写入**（多账号时不再互相覆盖） | 多账号环境建议升 |
| 1.28.0 | 新增 `sns media` / `sns comments`；`sns capture-key` 可用共享口令派生；`sns timeline` 增加 `media`/`nickname` 等字段 | 只加命令与字段；`media_count` 语义从"ContentObject 个数"改成"媒体条目数"（一条 9 图动态从 1 变 9）——**如果你读过这个字段，需要对一下** |

**你需要改代码吗**：如果只用了 `export` → 不用。如果用了 `sns stats` 的 `myPosts`，
1.28.0 之前带目录后缀的 wxid 会恒为 0，升级后变正常（是修复，不是破坏）。

## 从更早的 1.x 升上来

1.21 之前的老版本到 1.28 的差异超出了本文档要覆盖的范围，按上面那张表**倒序**看即可：
每个 minor 的变更都写在 `CHANGELOG.md`，搜 "BREAKING" 找不到就是没有破坏性变更。

## 判断"我能不能升"的三个问题

1. **Node 版本够吗**：`node -v` ≥ 24.0.0（`engines` 里写死；Node 22 上游 EOL 2027-04-30，已随 WF27-11 于 2027-01-01 提前退出支持）
2. **我用的是 CLI 还是 MCP**：两者都只读同一份本地数据，升级后跑一次 `check --json` 即可
3. **我读过哪个字段**：对着上表的"新增字段"一节看，只**加**的字段不会让你出错

## 旧版导出、升级与回滚回放（2027-10，WF27-24）

**升级前先验旧文件**：用两份离线样本和两个独立消费者/回读脚本确认你的代码能同时处理旧导出与新产物
（样本与命令见 [`examples/downstream/README.md`](../examples/downstream/README.md)）：

- 旧版 raw 数组（无 envelope/coverage）与旧 JSONL：新消费者仍能读，但会标 `completeness: "unverified"`，
  缺字段（如旧导出没有 `messageType`/`rawContent`）会列入 `missingFields`，不猜类型/发送者/内容/时间。
- 当前 `weflow-message/v1` 信封：字段只增不改；消费时按 `schema` 分支（有 envelope 用 `messages`/`coverage`/`meta`，
  顶层数组按旧 raw 读），不要假设顶层永远是数组。
- `docs/DATA_CONTRACT.md` 的兼容规则仍是底线：保留未知字段、缺发送者身份记 `unknown`、`coverage` 只是查询元数据
  （不等于数据库完整），完整度看 `meta.coverage`/warnings/failure/`mayHaveMore`。

**回滚回放（升级失败时的明确恢复路径）**：

1. **导出文件不会被失败写入破坏**：导出采用原子替换（失败保留上一次成功文件，见 D-293）；升级/写坏的新文件不会覆盖旧导出。
2. 若新版本本身有问题：装回上一版 npm 包（`npm i -g weflow-cli@<上一版本>`），旧导出文件继续留在本地，用
   `python scripts/export/readback.py <旧文件> --json` 确认旧 raw/JSONL 仍可读（`ok:true`），或直接用独立消费者读旧文件。
3. 若旧消费者只认 raw 数组、读不了新版 v1 信封：先保留/补一份 raw 导出（`export <会话> json`，不带 `--contract`），
   再升级消费者按 `schema` 分支；**不要**把 v1 信封直接喂给只认数组的旧代码。
4. 升级失败时损坏/截断/形状错误的文件会被明确拒绝（消费者退 1 并给出 `INVALID_JSON` / `INVALID_ENVELOPE` /
   `UNSUPPORTED_SHAPE`；`readback.py` 给出 `INVALID_JSON` 等错误码），不会"读成功"后带着半份数据继续。
5. 失败的新导出改名或删除后再重试；在旧导出可读之前不要删掉它。

已验证：两份离线样本在 Windows + Linux 的清洁目录由两个独立消费者与 `readback.py` 回读通过（仅合成数据；
未安装历史 npm 版本生成真机旧导出，未在 macOS 运行消费者——这些组合不写成已验证）。完整证据见
[`ops/2027-24-downstream-compat.md`](./ops/2027-24-downstream-compat.md)。

## Node 22 → Node 24（WF27-11，2027-01 提前执行）

- 最低支持 Node 从 22.13.0 升到 **24.0.0**（Node 24 LTS，维护至 2028-04-30）；Node 22 上游维护结束日 **2027-04-30**；经负责人指示已于 **2027-01-01** 提前退出支持。**最后支持 Node 22 的发布线是 1.40.2**（`engines >=22.13.0`）；最后验证版本 22.13.1 / 22.22.1。
- 升级：安装 Node 24（nodejs.org 或 `nvm install 24 && nvm use 24`）→ `node -v` 确认 ≥ v24 → `npm i -g weflow-cli@latest`（或本地新包）→ 跑 `weflow-cli --version` 与 `weflow-cli check --json`。命令、配置与数据无需迁移。
- 回退：如 Node 24 在目标平台阻塞，临时装回 Node 22.13.1 并 `npm i -g weflow-cli@1.40.2`；Node 22 上游 EOL 后不再有安全更新，仅作过渡，修好后尽快回 Node 24。证据见 [ops/2027-11-node22-exit.md](./ops/2027-11-node22-exit.md)。
- 当前 CI 组合为 Node 24（阻塞全量）+ Node 26（非阻塞前瞻）；Node 22 不再进入 CI 或发布门禁。

## 遇到问题

```bash
weflow-cli check --report     # 脱敏诊断，可直接贴进 issue
```

issue 地址：https://github.com/zhuobichen/weflow-cli/issues
