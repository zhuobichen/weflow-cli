# Contributing to weflow-cli

Thanks for improving weflow-cli. This project handles local personal data, so correctness, privacy and reproducibility matter more than broad refactors.

## Before opening an issue

Include the command you ran, the operating system, Node.js and Python versions, the WeChat version, and a minimal reproduction. Remove names, wxid values, database paths, API keys, tokens, chat content and screenshots containing private data.

For security-sensitive reports, use the process in [SECURITY.md](./SECURITY.md) instead of a public issue.

## Development setup

```powershell
git clone https://github.com/zhuobichen/weflow-cli.git
cd weflow-cli
npm install
python -m pip install -r requirements-lock-win.txt
npm run build
```

Use the platform lock file for Python dependencies: `requirements-lock-win.txt` on Windows, `requirements-lock-linux.txt` on Linux, `requirements-lock-macos.txt` on macOS. `weflow-cli setup`, CI and Release share these files; `requirements.txt` is the unpinned summary table. When adding or changing a dependency, update `requirements.txt` and all three lock files, then run `python -m pytest test/dependency_declared_test.py`.

Use `npm run dev -- <command>` while developing. Run `npm run build` before opening a pull request.

## Pull request guidelines

- Keep pull requests focused on one user-visible change or repair.
- Do not commit `.env`, `.mcp.json`, `output/`, databases, decrypted data, keys, tokens, chat exports or screenshots containing personal data.
- Update README, setup instructions or command help when a workflow changes.
- Explain the validation performed and any platform limitation in the pull request description.
- Preserve Windows compatibility unless the change explicitly documents a supported-platform adjustment.

## Documentation changes

Keep documentation responsibilities separate:

- `README.md`: product overview and shortest path to first use.
- `docs/SETUP.md`: a complete fresh-machine installation.
- `OPERATIONS.md`: maintenance and deep troubleshooting.
- `docs/MCP.md`: MCP client integration and tool boundaries.
- `docs/EVIDENCE_GUIDE.md`: evidence preservation and legal limitations.
- `docs/PROJECT_STATE.md`: current baseline, verified capabilities and constraints.
- `docs/DECISIONS.md`: durable design decisions and their consequences.
- `ARCHITECTURE.md`: current module boundaries and data flows.
- `OPERATIONS.md`: operational procedures and troubleshooting.

Before opening a PR, verify command examples against `weflow-cli <command> --help`, update the relevant documentation in the same change, and run `npm run build`, `npm test`, and `git diff --check`. Do not use the changelog as an engineering diary.
