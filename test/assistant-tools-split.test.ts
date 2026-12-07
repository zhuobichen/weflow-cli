/**
 * 方向 5 的漂移守卫：文本/HTML 簇必须住在 assistantToolText，且 assistantTools 只许变小。
 *
 * 拆 god-file 的风险是"搬出去又抄回来"或"新代码继续往老文件堆"。这两条各钉一头。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

const TOOLS = read('src/services/assistantTools.ts')
const TEXT = read('src/services/assistantToolText.ts')
const WIKI = read('src/services/assistantToolWiki.ts')
const DEFS = read('src/services/assistantToolDefs.ts')
const SKILLS = read('src/services/assistantToolSkills.ts')

/** 搬出第一簇之后的行数基线：**只许变小**（继续拆就下调它） */
const TOOLS_LINE_BASELINE = 2027

test('文本/HTML 簇的定义在新文件里，不在 god-file 里', () => {
  for (const name of ['isSafeUrl', 'stripTags', 'extractFromChallengePage', 'extractText',
                      'fetchArticleHtml', 'readTextLimited', 'articleTextFromHtml']) {
    assert.match(TEXT, new RegExp(`function ${name}\\b`), `${name} 应在 assistantToolText`)
    assert.ok(!new RegExp(`function ${name}\\b`).test(TOOLS),
      `${name} 又在 assistantTools 里定义了一份（搬出去又抄回来）`)
  }
})

test('assistantTools 仍然再导出那四个公开函数（现有 import 不用改）', () => {
  assert.match(TOOLS, /export \{ isSafeUrl, stripTags, extractFromChallengePage, extractText \}/)
})

test('SSRF 边界与逐跳复检的语义没被搬丢', () => {
  // 这两条是安全语义，搬动时必须原样保留
  assert.match(TEXT, /u\.protocol !== 'http:' && u\.protocol !== 'https:'/)
  assert.match(TEXT, /maxRedirects > 0 && opts\.allowHop && !opts\.allowHop\(current\)/)
})

test('god-file 只许变小', () => {
  const lines = TOOLS.split('\n').length
  assert.ok(lines <= TOOLS_LINE_BASELINE,
    `assistantTools 又变长了（${lines} > ${TOOLS_LINE_BASELINE}）：新代码请放到对应的分域文件`)
})

test('知识库/概念簇的定义在 assistantToolWiki，不在 god-file 里', () => {
  for (const name of ['vaultLineId', 'vaultLineLabel', 'toolLine', 'lineLabelOf', 'safeConceptFile',
                      'stripFrontmatter', 'pageBody', 'sourceLinks', 'findConceptPage', 'relatedNames',
                      'conceptSubgraph', 'conceptBrief', 'conceptNeighbors']) {
    assert.match(WIKI, new RegExp(`function ${name}\\b`), `${name} 应在 assistantToolWiki`)
    assert.ok(!new RegExp(`function ${name}\\b`).test(TOOLS),
      `${name} 又在 assistantTools 里定义了一份`)
  }
})

test('两条线的名单与注入点搬动后语义不变', () => {
  // 与 Python 侧 _utils.LINE_LABELS 由 concept-dirs-agreement 钉住；这里只确认它没被搬丢
  assert.match(WIKI, /VAULT_LINE_LABELS: Record<string, string> = \{ wiki: '文章线', chat: '聊天线' \}/)
  assert.match(WIKI, /WEFLOW_ASSISTANT_VAULT_DIR/)
})

test('assistantTools 仍再导出知识库簇的公开名字', () => {
  // 取「export { … } from './assistantToolWiki.js'」那一段，逐个名字在里面找
  const m = TOOLS.match(/export \{([\s\S]*?)\} from '\.\/assistantToolWiki\.js'/)
  assert.ok(m, '找不到从 assistantToolWiki 的再导出')
  for (const name of ['conceptNeighbors', 'conceptBrief', 'safeConceptFile', 'pageBody',
                      'conceptSubgraph', 'sourceLinks', 'VAULT_LINE_LABELS']) {
    assert.ok(new RegExp(`\\b${name}\\b`).test(m![1]), `${name} 没有再导出`)
  }
})

test('工具声明表在 assistantToolDefs，不在 god-file 里', () => {
  assert.match(DEFS, /export const TOOL_DEFS: ToolDef\[\] = \[/)
  assert.match(DEFS, /export interface ToolDef/)
  assert.ok(!/export const TOOL_DEFS: ToolDef\[\] = \[/.test(TOOLS),
    'TOOL_DEFS 又在 assistantTools 里定义了一份')
  // 声明与实现分家之后，registry 守卫仍要能同时看到两边
  assert.match(TOOLS, /export \{ TOOL_DEFS \} from '\.\/assistantToolDefs\.js'/)
  assert.match(TOOLS, /export async function executeTool/)
})

test('技能组实现在 assistantToolSkills，登记仍留在 executeTool', () => {
  for (const fn of ['listSkillsTool', 'readSkillTool', 'checkSkillsTool']) {
    assert.match(SKILLS, new RegExp(`export function ${fn}\\(`), `${fn} 应在 assistantToolSkills`)
    assert.ok(!new RegExp(`function ${fn}\\(`).test(TOOLS), `${fn} 又在 god-file 里定义了一份`)
  }
  // 注册表守卫盯的是 HANDLED_TOOL_NAMES：搬实现不能把登记一起搬走
  for (const name of ['list_skills', 'read_skill', 'check_skills']) {
    assert.ok(TOOLS.includes(`HANDLED_TOOL_NAMES.add('${name}')`), `${name} 的登记丢了`)
  }
})
