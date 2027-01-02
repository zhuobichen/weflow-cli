# 把 weflow-cli 接到你的客户端

[English quick start](#english-quick-start) · [验证方法与测试证据](MCP-VERIFY.md) · [权限范围](MCP.md) · [安装细节](SETUP.md)

## 先选运行位置

在微信数据所在的可信电脑上运行本地 stdio 服务。若客户端连接 SSH、容器或云工作区，先确认它在哪里启动命令。远端 PATH 和文件系统与本机不同。不要复制数据库、凭据或整份诊断输出到远端。

1. 建议 Node.js 24 LTS 和 Python 3.12。运行 `node -v` 和 `python3 --version`，Windows 可用 `py -3.12 --version`。源码最低 Node 24；1.41.0 起发布的包要求 Node 24，1.40.2 是最后支持 Node 22 的版本。
2. 安装 `npm install -g weflow-cli` 后检查 `weflow-cli --version`。若只试协议，先看[合成验证](MCP-VERIFY.md)。准备实际读取前先看 `weflow-cli setup --dry-run --json`，确认后再用 `weflow-cli setup` 安装自管虚拟环境依赖。运行 `weflow-cli check --json`，按 `readiness.tasks`、`configuration.initialized` 和 `nextSteps` 判断。检查命令成功不代表读到消息。
3. 下面只选一个客户端。备份配置，已有 weflow 时仅替换启动项，保留其他服务和需要的 env。`mcp-config --output … --yes` 会覆盖整个文件。旧版若给出以 `weflow-mcp` 为包名的 npx 配置，按下方手动改。`weflow-mcp` 是项目提供的命令别名，同名 npm 包来自另一仓库。`weflow-cli` 不带 `mcp` 会进入菜单。

## Claude Code

在目标项目执行，使用本机项目范围。已有同名服务时先查看其来源，避免重复添加。

```sh
claude mcp add --transport stdio --scope local weflow -- weflow-cli mcp
claude mcp get weflow
```

在 `/mcp` 核对状态与工具。参考 [Claude Code MCP](https://code.claude.com/docs/en/mcp)。

## Codex

```sh
codex mcp add weflow -- weflow-cli mcp
codex mcp list
```

也可手动合并进 `~/.codex/config.toml`。命令与手动配置二选一。用户级配置可被多个项目使用，请先核对范围。

```toml
[mcp_servers.weflow]
command = "weflow-cli"
args = ["mcp"]
```

参考 [Codex MCP](https://developers.openai.com/codex/mcp/)。

## Cursor

在可信项目的 `.cursor/mcp.json` 合并以下条目。只在确有需要时用全局 `~/.cursor/mcp.json`。不要将个人路径或秘密提交到项目。

```json
{"mcpServers":{"weflow":{"command":"weflow-cli","args":["mcp"]}}}
```

重载后在 MCP 设置中查看服务器与工具。参考 [Cursor MCP](https://cursor.com/docs/context/mcp)。

## Claude Desktop

通过 Settings → Developer → Edit Config 打开 `claude_desktop_config.json`，合并下列条目后完整退出并重开应用。macOS 通常在 `~/Library/Application Support/Claude/`，Windows 在 `%APPDATA%\Claude\`。

```json
{"mcpServers":{"weflow":{"command":"weflow-cli","args":["mcp"]}}}
```

参考 [连接本地服务](https://modelcontextprotocol.io/docs/develop/connect-local-servers)。

## VS Code

在可信工作区的 `.vscode/mcp.json` 合并。VS Code 使用 `servers`。检查工作区信任与启动提示，运行 `MCP: List Servers`，启动 weflow 并检查工具。

```json
{"servers":{"weflow":{"type":"stdio","command":"weflow-cli","args":["mcp"]}}}
```

参考 [VS Code MCP 配置](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)。

## 故障定位与退出

| 现象 | 最短排查路径 |
| --- | --- |
| 终端正常，桌面找不到命令或 Windows 无法启动 .cmd | 在目标机器执行 `node -p "process.execPath"` 与 `npm root -g`。确认第二个目录下 `weflow-cli/cli.cjs` 存在。把 command 改成第一个输出的绝对路径，args 依次填入 cli.cjs 的完整路径和 `mcp`。JSON 的 Windows 路径用 `/` 或双反斜线。不要把整条命令放进 command。 |
| 只有 python3，或提示 externally-managed-environment | 先看 setup 预览选的解释器。补齐对应 Python 的 venv 支持后重跑 setup。不要修改系统 pip 管理策略。 |
| 工具名含点被拒 | 只在确认此限制后按 [MCP.md](MCP.md) 配置 `WEFLOW_MCP_TOOL_SEP=_` 并重启，查找 `wechat_get_daily`。 |
| 服务启动但查不到数据 | 首先只核对工具清单。再确认执行用户、输出目录、可见性和相应任务就绪状态。没有日报时不能以读取命令替代生成。 |
| 要撤销 | 停止服务，恢复备份或仅移除新增的 weflow 条目，再重启客户端。不要删除数据目录。 |

**只列工具的检查**　让客户端显示 weflow 的工具列表，确认存在 `wechat.get_daily` 与 `wechat.get_topic`。不要让模型自动调用。目录可见只能证明握手和发现成功。调用前逐项确认读取、写盘、联网和模型外发权限。即使服务在本机，宿主也可能上传工具结果。

## English quick start

Install `weflow-cli` on the trusted client machine and ensure it is on the client's PATH. Use one client section above. Merge the entry into the existing configuration. For GUI clients, use the absolute Node executable and pass the full installed `cli.cjs` path followed by `mcp`. Inspect tools before making calls. A successful handshake says nothing about access to your data. Review the [synthetic check](MCP-VERIFY.md) and the host's model-sharing settings first.
