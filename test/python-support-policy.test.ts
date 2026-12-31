/**
 * WF27-22 / D-296：Python 支持范围政策守卫（2027-09 复核）。
 *
 * 判据：3.12 为主、3.13 已测原生依赖（Windows/Linux）且 CI 为预览、3.11 为旧环境并已写明
 * 退出步骤、3.10 不再支持（锁文件 numpy 2.3.5 要求 >=3.11）。这份政策散落在安装脚本、
 * `MIN_PYTHON`、REQUIRES、CI/Release、三份锁与多份文档里——任何一处漂了都应在测试里红。
 * 只读文件，不联网、不执行安装。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  MIN_PYTHON, MIN_PYTHON_LABEL, pythonVersionFromText, pythonVersionSupported,
} from '../src/utils/python.js'
import { REQUIRES } from '../src/services/cliContract.js'

const root = process.cwd()
const read = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n')

function job(ci: string, name: string, next: string): string {
  const start = ci.indexOf(`\n  ${name}:\n`)
  const end = ci.indexOf(`\n  ${next}:\n`, start + 1)
  assert.ok(start >= 0 && end > start, `没找到 ci.yml 的 ${name} job 边界（next=${next}）`)
  return ci.slice(start, end)
}

test('MIN_PYTHON 单一来源：当前最低 3.11；3.10 不支持，3.11/3.12/3.13 支持', () => {
  assert.deepEqual(MIN_PYTHON, { major: 3, minor: 11 })
  assert.equal(MIN_PYTHON_LABEL, '3.11+')
  assert.equal(pythonVersionSupported('Python 3.10.20'), false, '3.10 已因 numpy 2.3.5 与上游 EOL 退出')
  assert.equal(pythonVersionSupported('Python 3.11.9'), true)
  assert.equal(pythonVersionSupported('3.12.13'), true)
  assert.equal(pythonVersionSupported('Python 3.13.14'), true)
  assert.equal(pythonVersionSupported('Python 4.0.0'), true)
  assert.equal(pythonVersionSupported('not a version'), false, '解析不出主次版本必须判不支持，不能默认放行')
  assert.deepEqual(pythonVersionFromText('py 3.12'), { major: 3, minor: 12 })
  assert.equal(pythonVersionFromText(''), null)
})

test('安装脚本与 setup 使用同一最低版本 3.11，并推荐 3.12（不再接受 3.10）', () => {
  for (const file of ['scripts/install.sh', 'scripts/install.ps1']) {
    const text = read(file)
    assert.match(text, /\(3, 11\)/, `${file} 的最低版本判断应为 (3, 11)`)
    assert.doesNotMatch(text, /\(3, 10\)/, `${file} 不应再接受 3.10`)
    assert.match(text, /3\.12/, `${file} 应给出 3.12 的安装/提示入口`)
    assert.doesNotMatch(text, /Python 3\.10\+/, `${file} 不应再写 Python 3.10+`)
  }
  const setup = read('src/services/setupVenv.ts')
  assert.match(setup, /pythonVersionSupported\(version\)/, 'setup 的 findCreator 必须按 MIN_PYTHON 过滤解释器')
  assert.match(setup, /MIN_PYTHON_LABEL/, 'setup 的报错文案必须来自同一最低版本常量')
  assert.match(setup, /VENV_REMOVE_FAILED/, '--recreate 删不干净必须明确失败（Linux venv 符号链接曾触发）')
  const quiet = read('src/utils/quietFs.ts')
  assert.match(quiet, /lstatSync\(/, 'removeDirQuietly 必须用 lstat 不跟随符号链接')
  assert.match(quiet, /isSymbolicLink|realpathSync\.native/, '必须识别符号链接 / Windows junction')
})

test('REQUIRES / DOWNSTREAM / README / SETUP / EMBEDDING / llms.txt 的 Python 口径一致', () => {
  assert.ok(REQUIRES.python.startsWith('>=3.11'), `REQUIRES.python 最低版本应为 >=3.11，实际：${REQUIRES.python}`)
  assert.match(REQUIRES.python, /推荐 3\.12/)
  assert.match(REQUIRES.python, /3\.13 已测/)

  const downstream = read('docs/DOWNSTREAM.md')
  assert.ok(downstream.includes('>= 3.11'), 'DOWNSTREAM 必须写 >= 3.11')
  assert.match(downstream, /3\.12 为主/)
  assert.match(downstream, /3\.13 已测 Windows 原生依赖/)

  const zh = read('README.md')
  const en = read('README.en.md')
  assert.match(zh, /Python 3\.11\+（推荐 3\.12；3\.13 已测 Windows 原生依赖）/)
  assert.match(zh, /3\.10 .*不再支持|3\.10 .*已结束上游维护/)
  assert.match(zh, /3\.11 是旧环境，上游 2027-10 结束维护后退出/)
  assert.match(en, /Python 3\.11\+ \(3\.12 recommended; 3\.13 native dependencies tested on Windows\)/)
  assert.match(en, /3\.10 .*no longer supported|3\.10 is no longer supported/)
  assert.match(en, /3\.11 is a legacy environment and exits after upstream maintenance ends in October 2027/)

  const setup = read('docs/SETUP.md')
  assert.match(setup, /Python 支持范围/)
  assert.match(setup, /3\.11 退出步骤/)
  assert.match(setup, /\| \*\*3\.13\*\* \| 原生依赖已测/)
  assert.match(setup, /\| \*\*3\.12\*\* \| 主力 \/ 推荐/)
  assert.match(setup, /\| \*\*3\.11\*\* \| 旧环境/)
  assert.match(setup, /\| \*\*3\.10\*\* \| 不支持/)
  assert.match(setup, /Requires-Python.*>=3\.11|要求 ≥3\.11/)

  for (const file of ['docs/EMBEDDING.md', 'docs/ops/KEY_AND_INIT.md', 'docs/llms.txt', 'docs/TESTING.md', 'docs/PROJECT_STATE.md']) {
    const text = read(file)
    assert.doesNotMatch(text, /Python\s*(>=\s*|≥\s*)?3\.10|Python 3\.10\+/, `${file} 不应再把 3.10 写成支持/最低版本`)
  }
  assert.match(read('docs/EMBEDDING.md'), /Python ≥ 3\.11/)
  assert.match(read('docs/ops/KEY_AND_INIT.md'), /Python 3\.11\+（推荐 3\.12/)
  assert.match(read('docs/llms.txt'), /Python 3\.11\+ is required/)
  assert.match(read('docs/PROJECT_STATE.md'), /Python \*\*>= 3\.11\*\*/)
})

test('CI / Release：3.12 为主用、3.11 旧环境 job、3.13 非阻塞预览；所有带 Python 的 job 不再用 3.10', () => {
  const ci = read('.github/workflows/ci.yml')
  const release = read('.github/workflows/release.yml')
  assert.doesNotMatch(ci, /python-version: '3\.10'/)
  assert.doesNotMatch(release, /python-version: '3\.10'/)

  const p = job(ci, 'python', 'python311-legacy')
  assert.match(p, /python-version: '3\.12'/, 'Python 主 job 必须是 3.12')
  assert.match(p, /python -m unittest discover -s test -p '\*_test\.py'/)
  assert.match(p, /npm run build/)

  const legacy = job(ci, 'python311-legacy', 'python313-preview')
  assert.match(legacy, /python-version: '3\.11'/)
  assert.doesNotMatch(legacy, /continue-on-error:\s*true/, '3.11 旧环境仍是阻塞兼容回归，直到退出步骤执行')
  assert.match(legacy, /python -m unittest discover -s test -p '\*_test\.py'/)

  const preview = job(ci, 'python313-preview', 'release-consistency')
  assert.match(preview, /python-version: '3\.13'/)
  assert.match(preview, /continue-on-error:\s*true/, '3.13 在 Linux 首次 CI 验证前保持非阻塞预览')
  assert.match(preview, /requirements-lock-linux\.txt/)
  assert.match(preview, /npm run build/)
  assert.match(preview, /python -m unittest discover -s test -p '\*_test\.py'/)

  for (const [name, next] of [
    ['node', 'node24'], ['node24', 'node26-preview'], ['node26-preview', 'windows'],
    ['windows', 'python'], ['linux-write-path', 'macos'],
  ] as const) {
    const seg = job(ci, name, next)
    assert.match(seg, /python-version: '3\.12'/, `${name} job 的主用 Python 应为 3.12`)
  }
  const macos = ci.slice(ci.indexOf('\n  macos:\n'))
  assert.match(macos, /python-version: '3\.12'/, 'macos job 的主用 Python 应为 3.12')
  assert.match(release, /python-version: '3\.12'/, 'Release 的 Python 全量测试应主用 3.12')
})

test('三份平台锁文件与支持矩阵一致（3.11 最低、3.12 主用、3.13 已测）', () => {
  const win = read('requirements-lock-win.txt')
  const linux = read('requirements-lock-linux.txt')
  const macos = read('requirements-lock-macos.txt')
  assert.match(win, /^sqlcipher3-wheels==0\.5\.7$/m)
  assert.match(linux, /^sqlcipher3-binary==0\.6\.0$/m)
  assert.match(macos, /^sqlcipher3==0\.6\.5$/m)
  for (const [name, text] of [['win', win], ['linux', linux], ['macos', macos]] as const) {
    assert.match(text, /^numpy==2\.3\.5$/m, `${name} 锁应钉 numpy 2.3.5（其 Requires-Python >=3.11 是 3.10 退出的依据）`)
    assert.match(text, /3\.12/, `${name} 锁头注释应说明 3.12 为主用`)
  }
  assert.match(win, /3\.13\.14/)
  assert.match(linux, /3\.13/)
  assert.match(macos, /macOS 真机验证|未在 macOS 真机验证/, 'macOS 锁头必须如实写明真机未验证')
})

test('证据文档记录 3.13 原生依赖、3.12/3.13 全量、安装/回滚、3.11 退出与未验证边界', () => {
  const doc = 'docs/ops/2027-22-python-support-review.md'
  assert.ok(existsSync(join(root, doc)), '缺少 WF27-22 证据文档')
  const text = read(doc)
  for (const needle of [
    '3.13.14', '3.12.13', '3.12.3', '2186 passed / 11 skipped / 0 failed', '2162 passed / 11 skipped / 0 failed',
    '3.11 退出步骤', '回滚', '未验证',
  ]) {
    assert.ok(text.includes(needle), `证据文档缺少 ${needle}`)
  }
  assert.match(text, /VENV_REMOVE_FAILED|removeDirQuietly/, '证据文档应记录 Linux 回滚发现的 quietFs 缺陷')
  assert.match(text, /macOS.*未验证|未验证.*macOS/, '必须标注 macOS 未验证')
  assert.match(text, /python313-preview/)
  assert.match(text, /3\.10 退出|3\.10.*不支持/)
})
