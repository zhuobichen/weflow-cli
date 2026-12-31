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
  assert.match(text, /22\.13/)
  assert.match(text, /\(3, 10\)|\(3,10\)/)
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
  assert.match(text, /22\.13/)
  assert.match(text, /\(3, 10\)/)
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
  assert.match(docker, /FROM node:22\.13/)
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
  const end = ci.indexOf('\n  release-consistency:', start)
  assert.ok(start >= 0 && end > start, '没找到 ci.yml 的 python job 边界')
  const job = ci.slice(start, end)
  assert.match(job, /actions\/setup-node@v7/)
  assert.match(job, /npm ci/)
  assert.match(job, /npm run build/)
  assert.ok(job.indexOf('npm run build') < job.indexOf('python tests'), 'dist 必须在 python tests 之前构建')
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
