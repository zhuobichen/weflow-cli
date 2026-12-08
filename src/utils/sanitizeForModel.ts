/**
 * **孤立代理字符**（lone surrogate）→ `U+FFFD`。
 *
 * 为什么必须有这一层：微信的文本里会出现不成对的 UTF-16 代理项（实测：群名带 emoji 的
 * `G8【果果】运动🥇美食好价`，取最近 30 天消息后有一条消息正文里就有 1 个孤立代理）。
 * `JSON.stringify` 会把它写成 `\udXXX` 形式，语法上是合法 JSON，但**服务端的 JSON 解析器拒绝**，
 * 整条请求 400，用户看到的是"大脑暂时离线"——一次失败会把这一轮的全部工具结果丢掉。
 *
 * 2026-12-08 实机长程测试撞到：多工具问题（3 个群 × 最近 30 天）触发 400，`stop=llm-error`。
 * 修法是在**送模型之前**把这类字符换成替换符，而不是让整轮失败、把已查到的数据全扔掉。
 */
// 源码以字符串保存、每次调用新建 RegExp：模块级带 `g` 的正则在 `test()` 之后会留下 `lastIndex`，
// 下一次 `test()` 可能从中间开始数（实测 `/(x)/g.test('x')` 连调两次，第二次是 false）。
// 这类状态 bug 平时不显形，一旦被并发/重入撞上就是"消毒有时不生效"。
const LONE_SURROGATE_SOURCE = '[\\uD800-\\uDBFF](?![\\uDC00-\\uDFFF])|(?<![\\uD800-\\uDBFF])[\\uDC00-\\uDFFF]'

/** 统计一段文本里有几个孤立代理（测试与审计用；`sanitizeForModel` 的判据） */
export function countLoneSurrogates(text: string): number {
  if (!text) return 0
  return (text.match(new RegExp(LONE_SURROGATE_SOURCE, 'g')) ?? []).length
}

/** 送模型前先过一遍：孤立代理会让服务端 JSON 解析器整条拒掉 */
export function sanitizeForModel(text: string): string {
  if (!text || countLoneSurrogates(text) === 0) return text
  return text.replace(new RegExp(LONE_SURROGATE_SOURCE, 'g'), '\uFFFD')
}
