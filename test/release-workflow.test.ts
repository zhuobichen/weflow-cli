/**
 * P2-1/P2-3/P2-4：安装脚本、发布 workflow、排障/风险文档与 Agent 提示词的存在性与安全约束。
 * 只做静态检查 + 可用的 shell/pwsh 语法检查，不执行安装。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = process.cwd()
const read = (p: string) => readFileSync(join(root, p), 'utf8')

test('install.sh：官方源、版本检查、setup/check、无下载/提权模式', () => {
  const text = read('scripts/install.sh')
  assert.match(text, /^#!\/usr\/bin\/env bash/)
  assert.match(text, /major>=24/, 'install.sh 的 Node 门槛应为 >=24（WF27-11）')
  assert.match(text, /需要 >=24/, 'install.sh 的报错提示应写需要 >=24')
  assert.doesNotMatch(text, /22\.13/, 'install.sh 不应再接受/宣传 Node 22.13（已 EOL 退出）')
  assert.doesNotMatch(text, /\(a>22\)/, 'install.sh 不应保留旧的 Node 22 判断')
  assert.match(text, /\(3, 11\)|\(3,11\)/)
  assert.doesNotMatch(text, /\(3, 10\)|\(3,10\)/, '最低 Python 门槛已抬到 3.11（WF27-22）')
  assert.match(text, /3\.12/)
  assert.match(text, /https:\/\/registry\.npmjs\.org/)
  assert.match(text, /npm install -g weflow-cli/)
  assert.match(text, /weflow-cli setup --json/)
  assert.match(text, /weflow-cli check --json/)
  assert.match(text, /--dry-run/)
  assert.match(text, /mcp-config/)
  assert.match(text, /SKILL\.md/)
  for (const banned of ['curl ', 'wget ', '| sh', '| bash', 'eval ']) {
    assert.equal(text.includes(banned), false, `install.sh 不应包含 ${banned}`)
  }
  const hasBash = spawnSync('bash', ['--version'], { encoding: 'utf8' }).status === 0
  if (hasBash) {
    const syntax = spawnSync('bash', ['-n', join(root, 'scripts', 'install.sh')], { encoding: 'utf8' })
    assert.equal(syntax.status, 0, syntax.stderr)
  }
})

test('install.ps1：官方源、版本检查、无下载/执行表达式模式', () => {
  const text = read('scripts/install.ps1')
  assert.match(text, /param\(\s*\[switch\]\$DryRun/)
  assert.match(text, /Get-Command node/)
  assert.match(text, /major>=24/, 'install.ps1 的 Node 门槛应为 >=24（WF27-11）')
  assert.match(text, /需要 >=24/, 'install.ps1 的报错提示应写需要 >=24')
  assert.doesNotMatch(text, /22\.13/, 'install.ps1 不应再接受/宣传 Node 22.13（已 EOL 退出）')
  assert.doesNotMatch(text, /\(a>22\)/, 'install.ps1 不应保留旧的 Node 22 判断')
  assert.match(text, /\(3, 11\)/)
  assert.doesNotMatch(text, /\(3, 10\)/, '最低 Python 门槛已抬到 3.11（WF27-22）')
  assert.match(text, /3\.12/)
  assert.match(text, /https:\/\/registry\.npmjs\.org/)
  assert.match(text, /npm install -g weflow-cli/)
  assert.match(text, /weflow-cli setup --json/)
  assert.match(text, /weflow-cli check --json/)
  assert.match(text, /mcp-config/)
  for (const banned of ['Invoke-WebRequest', 'Invoke-Expression', 'Start-BitsTransfer', 'curl ']) {
    assert.equal(text.includes(banned), false, `install.ps1 不应包含 ${banned}`)
  }
  const pwsh = spawnSync('pwsh', ['-NoProfile', '-Command', '[scriptblock]::Create((Get-Content -Raw scripts/install.ps1)) | Out-Null'], {
    cwd: root, encoding: 'utf8',
  })
  if (pwsh.status !== null && pwsh.status !== 0) {
    // 某些环境没有 pwsh：只在真的运行了且语法错时失败
    if (!/not recognized|不是内部或外部命令|No such file/i.test(pwsh.stderr || '')) {
      assert.equal(pwsh.status, 0, pwsh.stderr)
    }
  }
})

test('release.yml：tag/workflow_dispatch、版本一致性、全量测试、NPM_TOKEN 门、GitHub Release', () => {
  const text = read('.github/workflows/release.yml')
  assert.match(text, /tags:\s*\n\s*-\s*'v\*'/)
  assert.match(text, /workflow_dispatch:/)
  assert.match(text, /publish:[\s\S]*?default:\s*false/)
  assert.match(text, /package-lock\.json/)
  assert.match(text, /server\.json/)
  assert.match(text, /check_readme_commands\.py/)
  assert.match(text, /npm test/)
  assert.match(text, /pytest/)
  assert.match(text, /npm pack --dry-run/)
  assert.match(text, /secrets\.NPM_TOKEN/)
  assert.match(text, /npm publish --access public/)
  assert.match(text, /already published; skipping npm publish/, '已发布过的版本再次触发 workflow 时不应重复 npm publish（但仍建 Release）')
  assert.match(text, /registry\.npmjs\.org\/weflow-cli/)
  assert.ok(text.includes('registry check failed for weflow-cli@$VERSION'), '网络错误不能当成未发布而盲目 publish')
  assert.ok(text.includes('refusing to publish without a definite 404'))
  assert.ok(text.includes('for attempt in 1 2 3'))
  assert.match(text, /gh release create/)
  assert.match(text, /registry-url:\s*'https:\/\/registry\.npmjs\.org'/)
  assert.equal(/npm_[A-Za-z0-9]{20,}/.test(text), false, '不能硬编码 npm token')
})

test('release.yml 的 actions major 与 ci.yml 一致（v7 已核实存在，防版本漂移）；非 actions/* 必须 pin 40 位 SHA', () => {
  const release = read('.github/workflows/release.yml')
  const ci = read('.github/workflows/ci.yml')
  const actionRefs = (text: string) => [...text.matchAll(/uses:\s+([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([A-Za-z0-9_.-]+)/g)]
    .map(m => `${m[1]}@${m[2]}`)
  const ciRefs = actionRefs(ci)
  const rel = [...release.matchAll(/uses:\s+([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([A-Za-z0-9_.-]+)/g)]
  assert.ok(rel.length >= 3)
  for (const m of rel) {
    const action = m[1]
    const ref = m[2]
    if (action.startsWith('actions/')) {
      assert.ok(ciRefs.includes(`${action}@${ref}`), `${action}@${ref} 不在 ci.yml 的已验证 action 列表里（先核实 tag 存在再同步）`)
    } else {
      assert.match(ref, /^[0-9a-f]{40}$/, `${action} 必须 pin 40 位 commit SHA（不用可变 tag）`)
    }
  }
})

test('分发清单：npm mcpName 与 server.json 一致，glama/Dockerfile/MCP Registry job 就位', () => {
  const pkg = JSON.parse(read('package.json'))
  const server = JSON.parse(read('server.json'))
  assert.equal(pkg.mcpName, 'io.github.zhuobichen/weflow-cli')
  assert.equal(pkg.mcpName, server.name)
  assert.equal(pkg.version, server.version)
  assert.equal(server.packages[0].identifier, pkg.name)
  assert.equal(server.packages[0].version, pkg.version)
  const glama = JSON.parse(read('glama.json'))
  assert.ok(Array.isArray(glama.maintainers) && glama.maintainers.includes('zhuobichen'))
  const docker = read('Dockerfile')
  assert.match(docker, /FROM node:24(?:-|\b)/, 'Dockerfile 应使用 Node 24（WF27-11）')
  assert.doesNotMatch(docker, /FROM node:22\.13/)
  assert.match(docker, /npm ci/)
  assert.match(docker, /npm run build/)
  assert.match(docker, /python3 -m pip install/)
  assert.match(docker, /ENTRYPOINT \["node", "mcp-entry\.mjs"\]/)
  const release = read('.github/workflows/release.yml')
  assert.match(release, /mcp-registry:/)
  assert.match(release, /mcp-publisher/)
  assert.match(release, /login github-oidc/)
  assert.match(release, /sigstore\/cosign-installer@[0-9a-f]{40}/)
  assert.match(release, /MCP_PUBLISHER_VERSION: v1\.8\.42/)
})

test('P2-3/P2-4 文档：风险矩阵、排障顺序、SKILL、提示词示例、README/llms 入口', () => {
  const compat = read('docs/COMPATIBILITY.md')
  assert.match(compat, /## Risk matrix/)
  assert.match(compat, /SECURITY\.md/)
  assert.match(compat, /keyProviders/)
  const faq = read('docs/FAQ.md')
  assert.match(faq, /check --json/)
  assert.match(faq, /check --report/)
  assert.match(faq, /COMPATIBILITY\.md/)
  assert.match(faq, /key-provider resolve/)
  const skill = read('skills/weflow-cli/SKILL.md')
  assert.match(skill, /## 排障/)
  assert.match(skill, /check --report/)
  assert.match(skill, /docS\/COMPATIBILITY\.md/i)
  const prompts = read('docs/prompts.md')
  for (const topic of ['Daily brief', 'Storage cleanup', 'Annual report', 'Evidence package', 'Check / troubleshooting']) {
    assert.ok(prompts.includes(topic), `prompts.md 缺 ${topic}`)
  }
  const zh = read('README.md')
  const en = read('README.en.md')
  assert.match(zh, /docs\/prompts\.md/)
  assert.match(en, /docs\/prompts\.md/)
  assert.match(zh, /scripts\/install\.sh/)
  assert.match(en, /scripts\/install\.sh/)
  assert.match(read('docs/llms.txt'), /docs\/prompts\.md/)
  assert.ok(existsSync(join(root, 'docs', 'prompts.md')))
})

test('CI 的 python job 在 Python 测试前构建 dist（check_readme_commands_test 需要 cli.cjs 可运行）', () => {
  const ci = read('.github/workflows/ci.yml').replace(/\r\n/g, '\n')
  const start = ci.indexOf('\n  python:\n')
  const end = ci.indexOf('\n  python311-legacy:', start)
  assert.ok(start >= 0 && end > start, '没找到 ci.yml 的 python job 边界')
  const job = ci.slice(start, end)
  assert.match(job, /actions\/setup-node@v7/)
  assert.match(job, /npm ci/)
  assert.match(job, /npm run build/)
  assert.ok(job.indexOf('npm run build') < job.indexOf('python tests'), 'dist 必须在 python tests 之前构建')
})

test('CI 的 Node 24 主力、Node 26 前瞻与 Python 3.12 主用 / 3.11 旧环境 / 3.13 预览（WF27-02 / WF27-11 / WF27-22）', () => {
  const ci = read('.github/workflows/ci.yml').replace(/\r\n/g, '\n')
  const job = (name: string, next: string) => {
    const start = ci.indexOf(`\n  ${name}:\n`)
    const end = ci.indexOf(`\n  ${next}:\n`, start + 1)
    assert.ok(start >= 0 && end > start, `没找到 ci.yml 的 ${name} job 边界`)
    return ci.slice(start, end)
  }
  const release = read('.github/workflows/release.yml').replace(/\r\n/g, '\n')
  // Node 24 主力（WF27-11）：Node 22 已退出，node job 直接跑 Node 24 全量 npm test，必须是阻塞 job。
  const n24 = job('node', 'node26-preview')
  assert.match(n24, /runs-on: ubuntu-latest/)
  assert.match(n24, /node-version: '24'/)
  assert.match(n24, /npm ci/)
  assert.match(n24, /npm run build/)
  assert.match(n24, /npm test/, 'Node 24 主力应跑全量 npm test（不是子集）')
  assert.doesNotMatch(n24, /continue-on-error:\s*true/, 'Node 24 主力必须是阻塞 job，不能是 continue-on-error 空壳')
  assert.doesNotMatch(n24, /requirements-lock-win\.txt/, 'ubuntu 上的 Node 24 job 应装 Linux 锁文件')
  assert.doesNotMatch(ci, /\n  node24:\n/, 'WF27-11 后不再保留重复的 node24 对照 job')
  assert.doesNotMatch(ci, /node-version: '22\.13'/, 'CI 不再使用 Node 22（已 EOL 退出）')
  assert.doesNotMatch(ci, /node-version: '22'/, 'CI 不应再出现任何 Node 22 版本')
  assert.match(release, /node-version: '24'/, 'Release 主用 Node 24（WF27-11）')
  assert.doesNotMatch(release, /node-version: '22\.13'/, 'Release 不再使用 Node 22（已 EOL 退出）')

  // Node 26 前瞻：非阻塞，跑执行包 evidence/runtime-test.csv 的同一组 8 个文件。
  const n26 = job('node26-preview', 'windows')
  assert.match(n26, /node-version: '26'/)
  assert.match(n26, /continue-on-error:\s*true/, 'Node 26 前瞻是非阻塞 job，失败只作信号')
  for (const file of ['mcp-protocol', 'mcp-tool-naming', 'help-startup', 'output-fav-failure',
    'read-coverage-cli', 'assistant-eval', 'assistant-eval-egress', 'agent-cli-probe-scoring']) {
    assert.match(n26, new RegExp(`test/${file}\\.test\\.ts`), `Node 26 前瞻缺少 ${file}.test.ts`)
  }

  // Python 3.12 为主（WF27-22）：主 job 装 Linux 锁文件 + pytest 后跑全量 unittest discover。
  const p312 = job('python', 'python311-legacy')
  assert.match(p312, /python-version: '3\.12'/)
  assert.match(p312, /pip install --quiet -r requirements-lock-linux\.txt/)
  assert.match(p312, /npm run build/)
  assert.match(p312, /python -m unittest discover -s test -p '\*_test\.py'/)

  // 3.11 旧环境：退出前保留阻塞全量回归；3.13 预览：非阻塞（Linux 首次运行待 push 验证）。
  const p311 = job('python311-legacy', 'python313-preview')
  assert.match(p311, /python-version: '3\.11'/)
  assert.doesNotMatch(p311, /continue-on-error:\s*true/, '3.11 旧环境仍是支持的兼容 job，不能是空壳')
  assert.match(p311, /python -m unittest discover -s test -p '\*_test\.py'/)

  const p313 = job('python313-preview', 'release-consistency')
  assert.match(p313, /python-version: '3\.13'/)
  assert.match(p313, /continue-on-error:\s*true/, '3.13 预览在 Linux 首次 CI 运行前是非阻塞 job')
  assert.match(p313, /pip install --quiet -r requirements-lock-linux\.txt/)
  assert.match(p313, /npm run build/)
  assert.match(p313, /python -m unittest discover -s test -p '\*_test\.py'/)

  // 其余带 Python 的 job 统一为 3.12（不再有 3.11 作为主用）。
  for (const [name, next] of [['node', 'node26-preview'], ['node26-preview', 'windows'],
    ['windows', 'python'], ['linux-write-path', 'macos'], ['macos', '']] as const) {
    const seg = next ? job(name, next) : ci.slice(ci.indexOf('\n  macos:\n'))
    assert.match(seg, /python-version: '3\.12'/, `${name} job 的主用 Python 应为 3.12`)
  }
})

test('CI / Release 依赖安装走平台锁文件；CI 有 windows job（WP2）', () => {
  const ci = read('.github/workflows/ci.yml').replace(/\r\n/g, '\n')
  const release = read('.github/workflows/release.yml').replace(/\r\n/g, '\n')
  // 三个平台锁文件都必须被 CI 用到，Release 用 Linux 锁文件；手写包名清单会随用例/上游漂移。
  assert.match(ci, /pip install --quiet -r requirements-lock-linux\.txt/, 'ubuntu job 应装 Linux 锁文件')
  assert.match(ci, /pip install --quiet -r requirements-lock-macos\.txt/, 'macos job 应装 macOS 锁文件')
  assert.match(ci, /pip install --quiet -r requirements-lock-win\.txt/, 'windows job 应装 Windows 锁文件')
  assert.match(release, /pip install --quiet -r requirements-lock-linux\.txt/, 'Release 应装 Linux 锁文件')
  // windows job：runs-on windows-latest、先 build 再跑核心 Node/Python 子集。
  const start = ci.indexOf('\n  windows:\n')
  const end = ci.indexOf('\n  python:\n', start)
  assert.ok(start >= 0 && end > start, '没找到 ci.yml 的 windows job')
  const job = ci.slice(start, end)
  assert.match(job, /runs-on: windows-latest/)
  assert.match(job, /actions\/setup-node@v7/)
  assert.match(job, /actions\/setup-python@v7/)
  assert.match(job, /npm ci/)
  assert.match(job, /npm run build/)
  assert.ok(job.indexOf('npm run build') < job.indexOf('node --import tsx --test'), 'Node 测试前应先构建')
  assert.match(job, /node --import tsx --test[\s\S]*help-startup\.test\.ts/)
  assert.match(job, /python -m pytest -q[\s\S]*dependency_declared_test\.py/)
  // 防假绿：windows job 不能是 continue-on-error 的空壳
  assert.doesNotMatch(job, /continue-on-error:\s*true/)
})

test('三份平台锁文件存在且都已钉版本', () => {
  for (const file of ['requirements-lock-win.txt', 'requirements-lock-linux.txt', 'requirements-lock-macos.txt']) {
    assert.ok(existsSync(join(root, file)), `缺 ${file}`)
    const lines = read(file).replace(/\r\n/g, '\n').split('\n')
      .map(l => l.trim()).filter(l => l && !l.startsWith('#'))
    assert.ok(lines.length >= 10, `${file} 只解析到 ${lines.length} 个包`)
    for (const line of lines) {
      assert.match(line, /^[A-Za-z0-9_.-]+==[0-9][A-Za-z0-9_.-]*$/, `${file} 里这行没钉版本：${line}`)
    }
  }
})

test('release.yml：平台包 WCDB 与主包同版本、同 token 门、可重复发布时跳过（WP3）', () => {
  const release = read('.github/workflows/release.yml').replace(/\r\n/g, '\n')
  const pkg = JSON.parse(read('package.json'))
  const sub = JSON.parse(read('packages/wcdb-win32-x64/package.json'))
  assert.equal(sub.name, 'weflow-cli-wcdb-win32-x64')
  assert.equal(sub.version, pkg.version, '平台包版本必须与主包同步')
  // 版本核对脚本必须把平台包纳入（不然只核主包会漏掉漂移）
  assert.match(release, /packages\/wcdb-win32-x64\/package\.json/, 'release.yml 的版本核对应读取平台包 version')
  // 平台包先于主包发布；已发布过则跳过；非 404 不盲发
  const platformStep = release.indexOf('Publish platform package to npm')
  const rootStep = release.indexOf('Publish to npm (only tag push')
  assert.ok(platformStep > 0 && rootStep > platformStep, '应先发布平台包再发布主包')
  const seg = release.slice(platformStep, rootStep)
  assert.match(seg, /npm publish \.\/packages\/wcdb-win32-x64 --access public/)
  assert.doesNotMatch(seg, /--workspace/, '平台包不是 npm workspace：workspace 链接会让非 Windows 的 npm ci 直接 EBADPLATFORM')
  assert.match(seg, /weflow-cli-wcdb-win32-x64@\$VERSION already published; skipping/)
  assert.match(seg, /refusing to publish without a definite 404/)
  assert.match(seg, /secrets\.NPM_TOKEN/)
  assert.equal(/npm_[A-Za-z0-9]{20,}/.test(seg), false, '不能硬编码 npm token')
})

test('发布演练守卫（WF27-28）：release.yml 版本一致性覆盖主包/锁/清单/平台包与平台 optionalDependency，RELEASING 写明演练与回滚', () => {
  const release = read('.github/workflows/release.yml').replace(/\r\n/g, '\n')
  const start = release.indexOf('Resolve tag/version and verify consistency')
  const end = release.indexOf('README command surface', start)
  assert.ok(start >= 0 && end > start, '没找到 release.yml 的版本一致性检查段')
  const seg = release.slice(start, end)
  for (const needle of [
    'p.version', 'l.version', "l.packages[''].version", 's.version',
    's.packages[0].version', 'p.optionalDependencies', 'lockRootOpt', 'w.version',
  ]) {
    assert.ok(seg.includes(needle), `版本一致性检查缺少 ${needle}`)
  }
  assert.match(seg, /Object\.values\(got\)\.some\(v => v !== want\)/, '任一版本位不等于 tag 版本必须失败')
  const releasing = read('docs/RELEASING.md')
  assert.match(releasing, /年度发布演练/, 'RELEASING 应记录年度发布演练')
  assert.match(releasing, /isLatest/, 'MCP Registry 必须按 isLatest（或最大版本）取最新，不能取列表第一条')
  assert.match(releasing, /weflow-cli-wcdb-win32-x64/, '回滚步骤应说明平台包残留清理')
  assert.match(releasing, /Trusted Publishing|NPM_TOKEN/, '发布前门槛应写明发布身份（NPM_TOKEN / Trusted Publishing）')
})
