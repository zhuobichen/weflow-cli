# 2027-09 WF27-22 Python 升级与支持范围复核

> 执行日：2026-12-31（提前执行 9 月维护项）。任务：**Python 升级与支持范围复核**；backlog 口径：**3.12 为主，3.13 测原生依赖，说明 3.11 退出步骤**；验收：**受支持平台有安装和回滚记录，无证据标未验证**。对应决策 [D-296](../DECISIONS.md#d-296)；进度见 [2027-plan-progress.md](./2027-plan-progress.md)。
>
> 范围：Windows 11 本机 + 腾讯云 Ubuntu 24.04（Linux）合成数据与干净 venv；不联网抓取用户数据、不调用付费模型、不写真实配置/微信数据、不改发布配置与已发布历史。9 月另一项「三平台核心任务复查」（WF27-23，负责人真机实测）是负责人任务，未代做。

## 0. 结论

| 版本 | 状态 | 证据摘要 | 未验证 / 边界 |
| --- | --- | --- | --- |
| **3.13** | 原生依赖已测（Windows、Linux）；CI 预览 | **Windows 11 x64 + CPython 3.13.14** 干净 venv：安装 `requirements-lock-win.txt` 全部 11 个包；原生/关键依赖导入与 sqlcipher 加密库建表/读写往返通过；全量 pytest **2186 passed / 11 skipped / 0 failed**（129 subtests，139.88s）。**Linux Ubuntu 24.04 + CPython 3.13.14** 干净 venv：安装 `requirements-lock-linux.txt` 全部 10 个包；原生依赖导入与 sqlcipher 往返通过；全量 pytest **2162 passed / 11 skipped / 0 failed**（129 subtests，128.83s）。CI 新增 `python313-preview`（非阻塞；push 后 CI run 53006697231 首次 Linux 运行 success） | **macOS 运行时与安装未验证**（仅核对锁文件 3.13 wheel 可下载）；`requirements-voice.txt` / `requirements-3x.txt` 可选依赖未在 3.13 下验证；真实微信数据与真实密钥提取未在 3.13 下跑（合成库/合成夹具） |
| **3.12** | **主力 / 推荐** | **Windows 3.12.13** 干净 venv 全量 **2186 passed / 11 skipped / 0 failed**（112.66s）；**Linux 3.12.3** 干净 venv 全量 **2162 passed / 11 skipped / 0 failed**（146.62s）。CI 的 `python`（主 job）/`windows`/`linux-write-path`/`macos` 与 Release 主用 3.12；`REQUIRES.python`、README/SETUP/DOWNSTREAM 等统一推荐 3.12 | **macOS 3.12 运行时未验证**（仅 wheel 可下载；CI `macos` job 仅覆盖不依赖微信客户端的路径，首跑已随 run 53006697231 通过）；真实微信数据未在 3.12 下重跑（本轮用合成夹具/合成库） |
| **3.11** | 旧环境，仍支持至 2027-10；已准备退出步骤 | **Windows 3.11.9** 全量 **2200 passed / 4 skipped / 0 failed**（113.83s；本机补齐可选依赖环境）；CI 保留 `python311-legacy` 全量回归；最低门槛已从 3.10 抬到 3.11（3.10 退出完成） | Linux 3.11 未单独在本机跑（CI `python311-legacy` 首次运行已随 run 53006697231 通过）；macOS 3.11 沿用 2026-12-05 真机记录 |
| **3.10** | **不支持（本轮退出）** | 上游 2026-10-01 已结束维护；锁文件 `numpy==2.3.5` 的 `Requires-Python` 为 `>=3.11`；用 pip 为 cp310/win_amd64 解析完整 Windows 锁实际失败：`No matching distribution found for numpy==2.3.5`。安装脚本与 `setup` 的最低门槛已从 3.10 改为 3.11，`MIN_PYTHON = {3, 11}` 是单一来源 | 无（已明确不支持） |

**本轮代码改动**：

- `src/utils/python.ts`：新增 `MIN_PYTHON = { major: 3, minor: 11 }`、`MIN_PYTHON_LABEL`、`pythonVersionFromText()`、`pythonVersionSupported()`（最低版本的单一来源；退出 3.11 只需把 minor 改成 12）。
- `src/services/setupVenv.ts`：`findCreator()` 解析 `--version` 并拒绝低于 `MIN_PYTHON` 的解释器（3.10 会在建 venv 前被跳过，不再装到一半失败）；`--recreate` 删除旧 venv 后复查目录，删不干净时明确返回 `VENV_REMOVE_FAILED`，不再继续落到 `VENV_INCOMPLETE` 或复用半个旧环境。
- `src/utils/quietFs.ts`（Linux 回滚演练抓到的真实缺陷）：`removeDirQuietly` 原来用 `statSync` 跟随符号链接，Linux venv 的 `lib64 -> lib` 被当目录递归、最后 `rmdirSync(链接)` 抛 `ENOTDIR` 且被吞掉，导致 `setup --recreate` 残留半棵 venv。现改为 `lstatSync` + 符号链接/junction 识别（POSIX 符号链接用 `unlinkSync`，Windows junction/目录链接用非递归 `rmdirSync`，只删链接不碰目标）、单条目失败不拖垮整树。
- `src/services/cliContract.ts`：`REQUIRES.python` 改为 `>=3.11（推荐 3.12；3.13 已测 Windows 原生依赖；NT/解密类命令需要；脚本不会自动装）`。
- 版本文案统一到 3.11+/推荐 3.12：`src/core/ntCore.ts`、`src/services/diagnosticReport.ts`、`bin/commands/{init,setup}.ts`、`scripts/install.sh`、`scripts/install.ps1`、`examples/daily-reader.py`。
- CI / Release：`.github/workflows/ci.yml` 的 `node`/`node24`/`node26-preview`/`windows`/`python`/`linux-write-path`/`macos` 全部主用 **3.12**；新增 `python311-legacy`（3.11 旧环境，阻塞全量，退出前保留）与 `python313-preview`（3.13，`continue-on-error: true`，非阻塞）；`.github/workflows/release.yml` 主用 3.12。
- 文档与锁文件：README / README.en / SETUP（新增「Python 支持范围」与「3.11 退出步骤」）/ DOWNSTREAM / EMBEDDING / KEY_AND_INIT / TESTING / llms.txt / PROJECT_STATE / 三份 `requirements-lock-*.txt` 头注释。
- 测试：更新 `test/release-workflow.test.ts`（install 脚本 3.11、python 主 job 3.12、3.11 旧环境、3.13 预览、其余 job 3.12）、`test/downstream-contract.test.ts`（`>= 3.11` + `REQUIRES.python`）、`test/nt-scan-errors.test.ts`（`Python 3.11+`）、`test/setup-cli.test.ts`（`removeDirQuietly` 目录链接回归）；新增 `test/python-support-policy.test.ts` 钉住本矩阵。

## 1. 3.12 为主

- Windows：uv 管理的 CPython **3.12.13** + 干净 venv（只装 `requirements-lock-win.txt` + pytest），全量 pytest **2186 passed / 11 skipped / 0 failed**（129 subtests，112.66s）。
- Linux：Ubuntu 24.04 系统 CPython **3.12.3** + 干净 venv（只装 `requirements-lock-linux.txt` + pytest），全量 pytest **2162 passed / 11 skipped / 0 failed**（129 subtests，146.62s）。
- 3.11 与 3.12/3.13 的全量跳过项一致：干净锁环境未装 PyMuPDF、python-docx/openpyxl/xlrd、无 ffmpeg、symlink、真实微信数据等（11 项；Linux 收集到的平台专属用例数少于 Windows，所以 pass 总数是 2162 对 2186，均 0 failed）。
- CI/Release：主用 job 全部切到 3.12；Linux 3.13 预览非阻塞；push 后首次 CI（run 53006697231，head 3d53586，2027-01-01）**10/10 jobs 全绿**，含 `python`（3.12）、`python311-legacy`、`python313-preview`、`windows`、`linux-write-path`、`macos`；`python313-preview` 首次 Linux 实跑通过，暂保持非阻塞（macOS 3.13 运行时未验证）。
- **边界**：Linux 3.12 已在真实 Linux 主机（腾讯云 Ubuntu 24.04）实测；CI 的 `macos` 3.12 与 `python313-preview` 首次运行已在 push 后 CI run 53006697231 通过（macOS job 仅覆盖不依赖微信客户端路径，不等于 macOS 真机全量/3.13 运行时验证）。

## 2. 3.13 原生依赖与全量

### 2.1 获取与隔离环境

- 本机原本只有 Python 3.11.9 与 uv 管理的 3.12.13；本轮用 uv 把 **CPython 3.13.14** 装到工作区 `_tools/tmp/uv-python`（未改系统全局 PATH/注册表，仅在隔离 venv 使用；`uv python install` 的快捷方式/注册表写入因权限被拒不影响解释器本体）。
- 干净 venv：`_tools/tmp/wf22-venv313`，只装 `requirements-lock-win.txt` + `pytest`（pip 安装 rc=0；日志 `_tools/tmp/wf22-313-pip.log`）。
- Linux：临时目录 `/tmp/wf22-linux` 内用 uv（0.14.0）装 **CPython 3.13.14** 到 `/tmp/wf22-linux/pythons`，干净 venv 只装 `requirements-lock-linux.txt` + pytest。

### 2.2 原生/关键依赖实测（Windows 3.13.14 与 Linux 3.13.14）

| 包（锁版本） | `Requires-Python`（安装元数据） | 3.13 实测 |
| --- | --- | --- |
| `sqlcipher3-wheels==0.5.7`（Win） / `sqlcipher3-binary==0.6.0`（Linux） | 未声明（有 cp313 预编译轮） | import `sqlcipher3` 成功；用合成密钥建加密库、`CREATE TABLE`、`INSERT`、`SELECT` 往返通过（Windows 与 Linux 均验证） |
| `pymem==1.14.0`（仅 Win） | `>=3.8,<4.0.0` | import 成功（纯 Python 轮）；**未**对真实微信进程做内存读取验证 |
| `cryptography==44.0.3` | `>=3.7, !=3.9.0, !=3.9.1` | import 成功（3.13 与 3.12 均报告 44.0.3） |
| `html2text==2025.4.15` | `>=3.9` | import 成功 |
| `zstandard==0.23.0` | `>=3.8` | import 成功 |
| `scrapling==0.4.11` | `>=3.10` | import 成功 |
| `numpy==2.3.5` | **`>=3.11`** | import 成功（3.13 报告 2.3.5）；3.10 无法安装的根因 |
| `pycryptodome==3.23.0` | 排除 3.0–3.6 | import `Crypto` 成功 |
| `pillow==10.4.0` | `>=3.8` | import `PIL` 成功（3.13 报告 10.4.0） |
| `requests==2.34.2` | `>=3.10` | import 成功 |
| `pyzipper==0.4.0` | `>=3.4` | import 成功 |

另：`weflow-cli check --json` 在隔离 HOME + 3.13 venv 下返回 `runtime.python.version = "Python 3.13.14"`，`dependencies.required` 的 `sqlcipher3`/`html2text`/`zstandard`/`cryptography` 全为 `true`，`dependencies.optional` 的 `scrapling`/`PIL`/`requests`/`pyzipper` 为 `true`、`fitz` 为 `false`（锁文件不含 PyMuPDF，与 3.12 相同）。

### 2.3 全量回归

| 平台 / 运行时 | 环境 | 结果 | 耗时 |
| --- | --- | --- | --- |
| Windows / 3.13.14 | 干净 venv（Win 锁 + pytest，最终树） | **2186 passed / 11 skipped / 0 failed**（129 subtests） | 139.88s |
| Windows / 3.12.13 | 干净 venv（Win 锁 + pytest，最终树） | **2186 passed / 11 skipped / 0 failed**（129 subtests） | 112.66s |
| Linux / 3.13.14 | 干净 venv（Linux 锁 + pytest，Ubuntu 24.04，Node 22.22.1 构建 dist，最终树） | **2162 passed / 11 skipped / 0 failed**（129 subtests） | 128.83s |
| Linux / 3.12.3 | 干净 venv（Linux 锁 + pytest，最终树） | **2162 passed / 11 skipped / 0 failed**（129 subtests） | 146.62s |
| Windows / 3.11.9 | 本机环境（补齐可选依赖，最终树） | **2200 passed / 4 skipped / 0 failed**（129 subtests） | 113.83s |

> Linux 首次上传漏了中文文件名的 118 个内置表情图（只传了 12 个 ASCII 名称），曾导致 9 项表情渲染测试失败；补全全部 tracked 文件后 0 failed。这是传输问题，不是 Python 3.13 回归。

## 3. 安装与回滚记录

### 3.1 Windows 11（本机，隔离 HOME）

- **3.13 安装**（`node cli.cjs setup --yes --json`，PATH 前置 3.13.14 venv，HOME=`_tools/tmp/wf22-setup-home`）：`success=true`，步骤 `create-venv`（由 python 创建）→ `upgrade-pip` → `pip-install`（11 个包）→ `verify-sqlcipher3`（import 通过）→ `runtime-prefers-venv`（`getPythonCommand()` 指向自管 venv）。生成 `~/.weflow-cli/venv` 的 Python 为 **3.13.14**，`import sqlcipher3, cryptography, zstandard, numpy, PIL, scrapling, pymem` 通过。
- **回滚到 3.12**（`node cli.cjs setup --recreate --yes --json`，PATH 前置 3.12.13 venv）：`success=true`，步骤 `remove-existing-venv`（venv）→ `create-venv` → `upgrade-pip` → `pip-install`（11 个包）→ `verify-sqlcipher3` → `runtime-prefers-venv`。venv Python 变为 **3.12.13**；随后不带 PATH 覆盖运行 `node cli.cjs check --json`，`runtime.python = {"available": true, "version": "Python 3.12.13"}`，required 依赖全 true，`optional.fitz=false`。自管 venv 优先于 PATH 的旧解释器（`python-cmd.json` 指向新 venv）。

### 3.2 Linux Ubuntu 24.04（腾讯云，临时目录 `/tmp/wf22-linux`，隔离 HOME）

- **3.13 安装**（`node cli.cjs setup --yes --json`，PATH 前置 3.13.14 venv，HOME=`/tmp/wf22-linux/setup-home`）：`success=true`，`create-venv`（由 python3 创建）→ `upgrade-pip` → `pip-install`（10 个包）→ `verify-sqlcipher3` → `runtime-prefers-venv`；venv Python 为 **3.13.14**，`import sqlcipher3, cryptography, zstandard, numpy, PIL, scrapling` 通过。
- **回滚到 3.12 首次失败并发现缺陷**：`setup --recreate --yes --json` 返回 `VENV_INCOMPLETE`——`remove-existing-venv` 报 ok 但 `venv` 目录仍在（只剩 `lib64` 等），随后 `create-venv` 被当成“已存在，跳过”，`venv/bin/python` 不存在。根因是 `removeDirQuietly` 用 `statSync` 跟随 `lib64 -> lib` 符号链接，递归后 `rmdirSync(链接)` 抛 `ENOTDIR` 被吞掉；Windows 没有这种 venv 布局，所以之前未暴露。
- **修复后重测**（`src/utils/quietFs.ts` + `setupVenv.ts` `VENV_REMOVE_FAILED` 复查）：在残留半棵 venv 的状态下执行同一 `setup --recreate --yes --json` → `success=true`，`remove-existing-venv` ok → `create-venv`（由 python3 创建）→ `upgrade-pip` → `pip-install`（10 个包）→ `verify-sqlcipher3` → `runtime-prefers-venv`；venv Python 变为 **3.12.3**；随后 `node cli.cjs check --json` 显示 `runtime.python = {"available": true, "version": "Python 3.12.3"}`，required 依赖全 true，`optional.fitz=false`。
- 回归测试：`test/setup-cli.test.ts` 新增「`removeDirQuietly` 不跟随目录符号链接（Linux venv 的 `lib64 -> lib`），链接目标不被删」（Windows 用 junction 覆盖；无创建链接权限的环境跳过）。

### 3.3 macOS / 其他平台状态

- **macOS**：无 Mac 真机可用。只核对 PyPI 元数据与 `pip download --only-binary --platform macosx_11_0_arm64`：`requirements-lock-macos.txt` 的全部包在 3.12 与 3.13 都有可解析 macOS 轮（含 `sqlcipher3==0.6.5`、`cryptography==41.0.7` abi3 轮）。**macOS 3.12/3.13 的真实安装、运行时、回滚均标未验证**；`macos` CI job 改为 3.12 后首次运行已随 CI run 53006697231 通过（仅不依赖微信客户端路径，不等于 macOS 真机全量）。
- **Linux 3.12/3.13**：已在腾讯云 Ubuntu 24.04 实测（见上）；`ubuntu-latest` CI 首次运行已随 run 53006697231 通过（`python` 3.12 / `python311-legacy` / `python313-preview` 均 success）。
- **3.10**：不支持（见 §0/§4）。

## 4. 3.10 退出（本轮完成）与 3.11 退出步骤（已准备）

### 4.1 3.10 为何退出

- Python 3.10 上游维护已于 2026-10-01 结束。
- 三份锁文件的 `numpy==2.3.5` 声明 `Requires-Python >=3.11`；用 pip 为 `cp310 / win_amd64` 解析完整 Windows 锁报 `ERROR: No matching distribution found for numpy==2.3.5`。此前文档写的“3.10 旧环境仍可运行”与锁定依赖不一致，本轮纠正。
- 已把 `scripts/install.sh`、`scripts/install.ps1` 的版本判断从 `(3, 10)` 改为 `(3, 11)`，提示从 `winget ... Python.Python.3.11` 改为 `3.12`；`setup` 的 `findCreator` 通过 `MIN_PYTHON` 拒绝 3.10；README/SETUP/DOWNSTREAM/EMBEDDING/KEY_AND_INIT/llms.txt 与 `REQUIRES.python` 全部改为 `>=3.11`（推荐 3.12）。

### 4.2 3.11 退出步骤（计划 2027-10-31 上游维护结束后执行；当前保留支持）

1. 把 `src/utils/python.ts` 的 `MIN_PYTHON.minor` 从 `11` 改为 `12`（`MIN_PYTHON_LABEL` 自动变为 `3.12+`；`setup` 的 `findCreator` 随即拒绝 3.11 及更低版本）。
2. 把 `scripts/install.sh` / `scripts/install.ps1` 的版本判断 `(3, 11)` 改为 `(3, 12)`，注释与提示改为 `Python 3.12+`；Windows winget 提示已是 `Python.Python.3.12`。
3. 更新版本文案：`src/services/cliContract.ts` 的 `REQUIRES.python`（`>=3.12...`）、`src/core/ntCore.ts`、`src/services/diagnosticReport.ts`、`src/services/setupVenv.ts` 提示、`bin/commands/{init,setup}.ts`；同步 README / README.en / SETUP / DOWNSTREAM / EMBEDDING / KEY_AND_INIT / llms.txt / PROJECT_STATE 与 `test/downstream-contract.test.ts`、`test/nt-scan-errors.test.ts`、`test/python-support-policy.test.ts`。
4. 从 `.github/workflows/ci.yml` 删除 `python311-legacy` job（保留 `python` 3.12 主 job 与 `python313-preview`）；`test/release-workflow.test.ts` 与 `test/python-support-policy.test.ts` 同步改为断言 3.12/3.13（不再断言存在 3.11 job）。
5. 更新三份 `requirements-lock-*.txt` 头注释与 `docs/SETUP.md` 支持表；跑 3.12 + 3.13 全量（Node 与 Python）与文档守卫；确认无 3.11 专属分支/依赖（当前锁文件与 `py39_annotations_guard_test.py` 只要求 ≥3.10 语法，3.12 完全满足）。
6. **回滚**：若退出后 3.12 在某平台出现阻塞，重装上一版 npm 包（`npm i -g weflow-cli@<上一版本>`）即可回到旧运行时组合；3.11 的兼容代码路径在 3.12 上仍可运行，本轮未引入数据格式迁移，默认 venv 可用 `setup --recreate` 重建。当前不删除 3.11 CI job 与 3.11 支持声明，避免在 3.11 上游维护结束前提前失去兼容回归。

## 4.3 最终树验证汇总

- 文档/发布守卫 **44/44**（8 个守卫文件 + 新增 `test/python-support-policy.test.ts` 6 项）；`check_readme_commands.py` 0 处不符；`npm run build` 0 错误。
- 全量 Node（Windows 11，Node v24.24.0）：**1913 项 = 1901 pass / 1 fail（既有 `daemon-ipc` Windows 临时目录 EPERM，用户 WIP 未动）/ 11 skipped**；较上轮 1906 项新增 7 项（本政策 6 项 + `removeDirQuietly` 链接回归 1 项）。
- 全量 Python（最终树，Windows）：3.13.14 **2186 passed / 11 skipped / 0 failed**；3.12.13 **2186 passed / 11 skipped / 0 failed**；3.11.9 **2200 passed / 4 skipped / 0 failed**。
- 全量 Python（Linux Ubuntu 24.04，最终树）：3.13.14 **2162 passed / 11 skipped / 0 failed**（128.83s）；3.12.3 **2162 passed / 11 skipped / 0 failed**（146.62s）；差异来自平台专属用例收集数。

### push 后 GitHub Actions CI 验证（2027-01-01）

- push `master` 后 CI run `53006697231`（workflow CI，event push，head `3d53586`，2026-12-31T17:16Z 触发，5m18s，conclusion success）：**10/10 jobs success**——`node`、`node24`、`node26-preview`、`windows`、`python`（3.12 主 job）、`python311-legacy`（3.11）、`python313-preview`（3.13）、`release-consistency`、`linux-write-path`、`macos`。（2027-01-01 WF27-11 后 CI job 数变为 9：`node` 直接跑 Node 24 全量、旧 `node24` 对照并入；run `53096107189`（head `88b2bc4`）9/9 jobs 全绿。）
- 闭合项：`python` 切 3.12 后全量、`python311-legacy` 3.11 全量、`python313-preview` 3.13 首次 Linux 运行、`windows`/`linux-write-path`/`macos` 切 3.12 后首次运行、Node 24/26-preview、release-consistency 均在 GitHub 托管 runner 通过。
- 仍未验证：macOS 3.13 运行时/全量、真实微信数据、`requirements-voice.txt`/`requirements-3x.txt` 在 3.13；`python313-preview` 仍保持非阻塞（首跑通过后再观察稳定性）；Windows/Linux 本机与腾讯云全量数字仍作为对照证据保留。

## 5. 未验证项与边界（明确标注）

- **macOS**：3.12/3.13 的安装、全量测试、回滚均为**未验证**（无真机；仅 wheel 可下载核对）。
- **CI**：WF27-22 执行时未 push，首次 GitHub Actions 运行待验证；后续 push 后 CI run `53006697231`（head `3d53586`）10/10 jobs 全绿，已闭合（见 §4.4）。Linux/Windows 的 3.12/3.13 全量数字仍是本机与腾讯云 Ubuntu 24.04 实测；CI 只证明托管 runner 路径通过，不替代 macOS 真机/真实数据验证；WF27-11 后 CI run 53096107189 9/9 jobs 全绿（job 数 10→9，node=Node 24 全量）。
- **可选依赖**：`requirements-voice.txt`、`requirements-3x.txt` 未在 3.13 下验证；`scrapling` 仅 import 与全量测试覆盖，未做真实外部站点抓取。
- **真实数据**：3.13 下只跑了合成加密库与合成夹具测试；未用真实微信数据库/密钥做 3.13 端到端（真实数据依赖用户本机，按约束不读取）。`pymem` 只验证 import，未做 3.13 + 真实微信进程内存读取。
- **3.13 支持级别**：当前为“原生依赖已测 + CI 预览”，不是“全平台正式支持”；`python313-preview` 已在 Linux GitHub runner 通过，但 macOS 3.13 运行时、真实数据与可选依赖未验证，暂保持预览表述。
- **负责人项**：WF27-23（三平台核心任务复查，负责人真机实测平台与日期）未代做；本文件不把维护 Agent 的 Windows/Linux 合成验证写成三平台真机复查结论。
