/**
 * CSV 的一小块公共实现（2026-12-09）。
 *
 * 为什么值得单独一个文件：本仓现在有两处要出 CSV——聊天记录导出与联系人导出。
 * 转义规则写两遍，早晚一处漏掉换行、另一处漏掉引号，然后"某一类导出打不开"。
 *
 * 三条规则都来自**真实打开时坏掉**的形态：
 * - **UTF-8 BOM**：不加的话 Excel 双击打开中文是乱码（最常见的"导出坏了"投诉）；
 * - **RFC 4180 引号**：字段里有逗号/引号/换行时必须整体包住，内部 `"` 写成 `""`，
 *   否则一条带逗号的消息会把后面几列挤到下一行；
 * - **CRLF 行尾**：Excel 与多数脚本都认，`\n` 在 Excel 里会在某些版本上粘成一行。
 */

const BOM = '\ufeff'

/** 一个字段的 CSV 形态：总是加引号（比"按需加"更不容易错，代价只是文件大一点）。 */
export function csvField(value: unknown): string {
  return `"${String(value ?? '').replace(/"/g, '""')}"`
}

/** 一行 CSV（字段之间逗号，**不带**行尾）。 */
export function csvLine(values: unknown[]): string {
  return values.map(csvField).join(',')
}

export interface CsvOptions {
  /** 是否加 UTF-8 BOM，默认加（Excel 打开中文需要） */
  bom?: boolean
}

/**
 * 表头 + 若干行 → 完整 CSV 文本。
 *
 * 用 `\r\n` 连接并以 `\r\n` 收尾：RFC 4180 要求行尾 CRLF，且末尾没有换行的文件
 * 在部分工具里会少读最后一行。
 */
export function toCsv(header: string[], rows: unknown[][], options: CsvOptions = {}): string {
  const bom = options.bom === false ? '' : BOM
  // **表头也加引号**（2026-12-10 审核 P3）：Python 侧用 `csv.QUOTE_ALL`，两边必须同一套，
  // 否则同一天导出的两个 CSV 在 diff/测试里会不一致。多几个引号换一致，值得。
  const lines = [csvLine(header), ...rows.map(csvLine)]
  return bom + lines.join('\r\n') + '\r\n'
}
