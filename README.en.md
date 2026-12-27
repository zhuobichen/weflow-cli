<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.svg">
    <img src="./docs/assets/hero.svg" width="312" alt="weflow-cli">
  </picture>
  <h3>Read your WeChat subscriptions in one daily digest. Find the words you remember.</h3>
  <p>Read, annotate, search and export on your computer. Connect your own agent through MCP.</p>
  <p><a href="#quick-start"><b>Install</b></a> · <a href="#what-it-does">What it does</a> · <a href="#hand-this-to-an-agent-two-steps">Agent / MCP</a> · <a href="#your-year-in-wechat">Annual report</a> · <a href="#try-the-reader">Try the reader</a> · <a href="./docs/README.md">Docs</a> · <a href="./README.md">简体中文</a></p>
</div>

## Hand this to an agent (two steps)

Send this to an agent that can run commands on this machine (Claude Code / Codex / Cursor):

```text
1. Check for weflow-cli. If missing, run npm install -g weflow-cli and weflow-cli setup.
   Run weflow-cli check --json. If it isn't ready, explain the next step and stop.
2. Once ready, run weflow-cli mcp-config and connect MCP using its output.
   List only the tools. Do not read messages, export files or send local identifiers,
   paths or configuration outside this computer.
```

The built-in assistant has 43 assistant tools. The MCP interface serves 47 tools. The sets overlap. Check what your client sends to its model before connecting.

[Agent guide](./docs/AGENT.md) · [SKILL.md](./skills/weflow-cli/SKILL.md) · [LLM index](./docs/llms.txt) · [Registry manifest](./server.json)

## Quick start

For your own data, use a computer signed in to your own WeChat account, with **Node.js 22.13+ and Python 3.10+**. Check [which versions were tested on Windows, macOS and Linux](./docs/COMPATIBILITY.md).

```bash
npm install -g weflow-cli
weflow-cli setup
weflow-cli check --json
```

`setup` installs runtime dependencies. A `success` result means the check ran. Inspect `configuration.initialized`, `dependencies` and `nextSteps` for readiness. See [setup](./docs/SETUP.md) for help.

**Find a quote.** Replace “联系人A” with the conversation you want to check. The first command requests five messages. The second searches visible conversations over the past 30 days.

```bash
weflow-cli messages "联系人A" -n 5 --json
weflow-cli search-messages -q "在船上" --since 30d
```

> Check coverage before drawing conclusions. An empty message result with `meta.coverage` set to `partial` or `unverified` cannot establish that something was never said. Even `complete` applies only to the query scope. Check `meta.pagination.mayHaveMore` for additional pages.

## What it does

| Goal | Start here |
| --- | --- |
| Save a conversation as a web page | `weflow-cli export "联系人A" html` |
| Find an article in WeChat Favorites | `weflow-cli fav list -t article -k "关键词"` |
| Explore links in an existing knowledge base | `weflow-cli wiki graph --open` |
| Ask a question and check its sources | [Evidence guide](./docs/ASK_EVIDENCE_MAP.md) · [Prompt examples](./docs/prompts.md) |
| Read your WeChat subscriptions, highlight and take notes | `weflow-cli daily --date YYYY-MM-DD --no-ai` · `weflow-cli daily-server --date YYYY-MM-DD --open` |
| Use results in scripts or applications | [Commands](./docs/COMMANDS.md) · [JSON contract](./docs/DATA_CONTRACT.md) · [HTTP API](./docs/HTTP_API.md) |

## Your year in WeChat

Which months were the busiest? Which day stands out? Look back at a year of conversations, replies and reading habits.

![The Letters by the Sea cover uses 162 sample messages over 12 active days.](./docs/images/annual-letter.png)

```bash
weflow-cli annual-report 2026 --hide-names --skip-ai
```

The default interactive report includes **six illustrated layouts**. [Download the sample HTML](https://github.com/zhuobichen/weflow-cli/raw/refs/heads/master/docs/showcase/annual-report-sample.html) to explore it in your browser, or read about [metrics and templates](./docs/ANNUAL_REPORT.md).

**Check before sharing.** `--hide-names` controls the display. The underlying HTML can still contain personal data. Share reviewed screenshots only.

## How it compares

| Interface | weflow-cli | Best for |
| --- | --- | --- |
| Browser | Digests, exported chats and annual reports | Reading at your own pace |
| CLI and JSON | Composable queries and exports | Regular archiving and data processing |
| MCP | ✅ 47 tools | Queries from your own agent |

For a desktop app, see [WeFlow](https://github.com/hicccc77/WeFlow) or [Moect](https://github.com/mofan6/Moect). These are independent projects. Integration examples include [WeChatAgent](https://github.com/sourcepro5/WeChatAgent), [she-love-me](https://github.com/863401402/she-love-me) and [wechat-bridge](https://github.com/zakir300408/wechat-bridge).

## Privacy and limits

- Use your own account on a device you control, only for data you own or have explicit permission to access. Follow local law and platform terms. Third-party tools may carry account risks.
- Local-first, with no built-in telemetry by default. Fetching articles, cloud routing, models and external clients may transmit requests, questions or related content. Keep exported files private.
- Set `readVisibility` to limit visible conversations. It defaults to off. MCP and the built-in assistant have no sending tools. See [security](./SECURITY.md).

## Try the reader

![The built-in daily reader shows two highlighted passages with their notes alongside the article.](./docs/images/daily-notes.png)

<sub>Actual built-in reader with fictional Chinese publications, articles, briefing and notes. Custom templates may look different.</sub>

You remember talking about a book on a boat, but the title escapes you. Open the first article, select **在船上** (“on the boat”), click **标记笔记** and write down a clue. Save it, refresh the page and use the notes button at the bottom right to see your note next to the original sentence.

**All you need is Python 3.10+ and the source tree.** The demo runs without a WeChat account, model or npm installation.

```bash
git clone --depth 1 https://github.com/zhuobichen/weflow-cli.git
cd weflow-cli
python examples/daily-reader.py
```

Open the local address printed in your terminal. On macOS or Linux you may need `python3`. Ctrl+C stops the server and removes the temporary files, including notes. Your browser may retain reading state.

![Eight demo articles in five categories, with search, unread filtering and favorites.](./docs/images/daily-reader.png)

Search for **自然观察簿** to find the story about a ginkgo tree, or open **文学** to read a letter from autumn. Reader favorites belong to the digest. Use `fav list` for your WeChat Favorites.

**Read your own digest.** Replace both occurrences of `YYYY-MM-DD` with the same date that has articles. Generate the digest, then open the local reader.

```bash
weflow-cli daily --date YYYY-MM-DD --no-ai
weflow-cli daily-server --date YYYY-MM-DD --open
```

`--no-ai` disables AI for this run. Fetching articles or images may still use the network. The demo briefing is hand-written. For an existing digest, run just the second command.

## Documentation

[All docs](./docs/README.md) · [FAQ](./docs/FAQ.md) · [Troubleshooting](./OPERATIONS.md) · [Upgrading](./docs/UPGRADING.md) · [Changelog](./CHANGELOG.md) · [Issues](https://github.com/zhuobichen/weflow-cli/issues)

<details>
<summary>Install scripts, local builds and integrations</summary>

The [macOS / Linux installer](./scripts/install.sh) and [Windows installer](./scripts/install.ps1) support `--dry-run`. Build and test from the repository root.

```bash
npm install
npm run build
npm test
python -m pytest test/
```

[Architecture](./ARCHITECTURE.md) · [Integration guide](./docs/DOWNSTREAM.md) · [Contributing](./CONTRIBUTING.md)

</details>

Thanks to [SQLCipher](https://github.com/sqlcipher/sqlcipher), [PyWxDump](https://github.com/xaoyaoo/PyWXDump), [WeChatMsg](https://github.com/LC044/WeChatMsg), [chatlog](https://github.com/sjzar/chatlog) and everyone who has contributed.

[MIT](./LICENSE) · An independent project unaffiliated with WeChat or Tencent.
