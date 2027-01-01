> **后续更新（2027-01-01）**：经负责人指示提前执行 WF27-11，Node 22 已退出支持（`engines >=24.0.0`；CI 主 job/Release/Docker/安装脚本均 Node 24，旧 `node24` 对照 job 合并入 `node`）；本文件保留 2026-12-31 演练快照，最新证据见 [2027-11-node22-exit.md](./2027-11-node22-exit.md)。

# 2027 运行环境迁移演练（WF27-09，3 月）

> 归档日期：2026-12-31（Asia/Shanghai）。对应 2027 年度执行包 WF27-09「发布环境迁移演练」——交付：验证 Node 24 和 Python 3.12 依赖，留旧版本支持说明；验收：干净安装、升级和回退各有证据，冲突则延期切换。**本轮只做本地演练与文档：未改 `engines` / 安装脚本最低门槛、未 push、未发版。**

## 支持窗口与迁移安排

| 运行时 | 当前状态 | 上游维护结束 | CI 基线 | 退出 / 迁移安排 |
| --- | --- | --- | --- | --- |
| Node 22.13 | 受支持（`engines >=22.13.0`；CI `node` job） | 2027-04-30 | **阻塞基线** | WF27-11（4 月）退出计划：到期后再把最低版本与 CI / 安装脚本 / 镜像 / 文档同步到 Node 24；本轮保留 |
| Node 24 | 推荐基线（CI `node24` 阻塞；本机 v24.24.0 全量通过） | 2028-04-30 | **阻塞基线** | 作为 2027 推荐版本 |
| Node 26 | 前瞻（CI `node26-preview` 非阻塞；8 文件子集本机 76/76） | 2029-04-30 | 非阻塞前瞻 | 完整三平台回归通过后再提高推荐版本 |
| Python 3.10 | 旧环境（上游 2026-10-01 EOL；README/文档已标注；`engines` 与安装门槛仍 ≥3.10） | 已结束 | 无 | 不阻断现有安装；旧用户按下方说明迁移到 3.11+ |
| Python 3.11 | 主力（CI `python` job；本机 3.11.9 全量 2177 pass） | 2027-10 | **阻塞基线** | WF27-22（9 月）准备 3.11 过渡 / 退出与 3.13 验证 |
| Python 3.12 | 基线（CI `python312` job；本机 3.12.13 干净锁环境全量 2163 pass / 11 skip） | 2028-10 | **阻塞基线** | 作为 2027 推荐版本 |

## 本地演练证据（Windows 11 x64，2026-12-31）

### 干净安装

- 候选包：本地 `npm pack` 的 `weflow-cli-1.40.2.tgz`（6,409,175 B / 617 文件；包版本仍 1.40.2，未改版本号）。
- Node **v24.24.0**，空前缀 `npm install -g --prefix <空目录> <tarball>` → rc=0，**47.5 s / 484 packages**；安装后 `--version`=1.40.2、`--help` 含「维护与进阶」、`capabilities --json`（version 1.40.2 / agent 1.4.0 / vendored 10）、`check --json` 可解析、MCP 握手 47 工具（`serverInfo.version=1.0.0`）、`WcdbCore.getDllPath()` 命中平台包 DLL。
- Python **3.12.13**（uv CPython，Windows）：干净 venv 只装 `requirements-lock-win.txt` + `pytest` → 安装成功（`sqlcipher3-wheels 0.5.7`、`cryptography 44.0.3`、`zstandard 0.23.0`、`scrapling 0.4.11`、`numpy 2.3.5`、`pillow 10.4.0`、`pycryptodome 3.23.0`），全量 **2163 passed / 11 skipped / 0 failed**（跳过 = 干净锁环境未装可选依赖）；Python 3.11.9 本机全量 **2177 passed / 4 skipped**。
- PyPI 核对：`sqlcipher3-wheels 0.5.7` 有 cp312 `win_amd64` 轮，`sqlcipher3-binary 0.6.0` 有 cp312 `manylinux x86_64` 轮（CI `python312` 用 Linux 锁文件可行）。
- 本机注意：pip 在中文路径 TEMP 下解包 `w3lib` 元数据会报 `No such file or directory`，换 ASCII 临时目录安装通过；是路径编码环境问题，不是锁文件问题。

### 升级与回退（同一前缀）

| 步骤 | 操作 | 结果 |
| --- | --- | --- |
| 1 已发布基线 | `npm install -g --prefix $P weflow-cli@1.40.2`（registry） | rc=0，**45 s**；`--version`=1.40.2；`--help` 不含「维护与进阶」（标记 = 0） |
| 2 升级候选 | 同前缀 `npm install -g --prefix $P weflow-cli-1.40.2.tgz` | rc=0，**33 s**（changed 484 packages）；`--version`=1.40.2；`--help` 含「维护与进阶」（标记 = 1） |
| 3 回退已发布 | 同前缀重装 `weflow-cli@1.40.2` | rc=0，**31 s**；`--version`=1.40.2；`--help` 不含「维护与进阶」（标记 = 0） |

> 因为本轮未 bump 版本号，升级/回退的判别标记用 `--help` 是否含 D-283 的「维护与进阶」分组；真正发布时应同时看 `--version` 与 dist-tags。三次操作均未触发 publish / tag。

### 旧版本支持说明（给旧用户）

- 仍可继续用 **Node 22.13 + Python 3.11** 运行 1.40.x；Node 22 的上游维护到 **2027-04-30**，Python 3.11 到 **2027-10**。计划在 2027-04（WF27-11）与 2027-09（WF27-22）分别安排退出与迁移说明；**在退出前不提高 `engines` 最低版本**。
- **Python 3.10** 自 2026-10-01 已结束上游维护：仍可运行但不再推荐。建议装 Python 3.11/3.12 后重建 `~/.weflow-cli/venv`（`weflow-cli setup` 按当前解释器重建），再跑 `weflow-cli check --json` 确认。
- **Node 22 → 24**：装 Node 24 后重跑 `npm i -g weflow-cli`（或直接复用全局安装）并运行 `weflow-cli --version` / `weflow-cli check --json`；1.40.x 不要求换命令或配置。
- **回退**：`npm i -g weflow-cli@1.40.2`（或你验证过的版本）重装即可；本轮候选与已发布同为 1.40.2，候选独有内容只有 D-283–D-287 的本地提交。
- **冲突/阻塞处理**：若 Node 24 或 Python 3.12 在目标平台失败，保持 22.13 / 3.11 为默认并**延期切换**，把失败写进 `docs/ops/2027-plan-progress.md`。本轮 Windows 本机未观察到冲突；Linux / macOS 首次实跑依赖 push 后的新 CI job。

## 未完成 / 待验证

- Linux、macOS 上的 Node 24 / Python 3.12 干净安装与升级 / 回退首次实跑（需 push 后由 `node24` / `python312` CI job 或远端机器验证；本轮仅 Windows 本机）。
- 真实微信数据路径在 Python 3.12 下的 `check --deep --json` / `messages` / `export` 未重跑（本机无真实库的受控范围；合成夹具全量已过）。
- WF27-11（退出过期运行时）按计划待 2027-04（Node 22 EOL 之后）执行：改 `engines`、安装脚本、CI、镜像与文档策略；本轮不提前收紧。
- WF27-22（Python 3.11 退出准备 / 3.13 验证）待 2027-09。
