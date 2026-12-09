/**
 * 联系人导出的行构造（纯函数，2026-12-09）。
 *
 * 为什么单独拆出来：导出这条路上有一条**纪律**要守住——本机标识（wxid / `@chatroom` 群 id）
 * 不进产物。微信对部分群不给显示名，`displayName` 直接就是 `43260451422@chatroom`；
 * 不拦的话导出的 CSV 第一列就是一堆 id（实测 500 行里有 9 行是这样）。
 *
 * 拆成纯函数是为了能直接测：命令层拿到数据后只剩"写文件"，没有可测的判断逻辑。
 */

export interface ContactLike {
  username?: string
  displayName?: string
  remark?: string
  nickname?: string
  alias?: string
  type?: string
}

/** 看起来像本机标识而不是名字：`wxid_*`、`*@chatroom`、`*@openim`。 */
export function looksLikeId(value: string): boolean {
  const text = String(value ?? '').trim()
  if (!text) return false
  return /^wxid_/i.test(text) || /@chatroom$/i.test(text) || /@openim$/i.test(text)
}

/** 导出的显示名：备注 > 显示名 > 昵称 > `（未命名）`；**标识不当名字**。 */
export function contactDisplayName(contact: ContactLike): string {
  for (const candidate of [contact.remark, contact.displayName, contact.nickname]) {
    const text = String(candidate ?? '').trim()
    if (text && !looksLikeId(text)) return text
  }
  return '（未命名）'
}

/** 导出的行：**不含 wxid**，只有人能读的字段。 */
export function contactRows(contacts: ContactLike[]): Array<Record<string, string>> {
  return contacts.map(c => ({
    name: contactDisplayName(c),
    remark: String(c.remark ?? ''),
    nickname: String(c.nickname ?? ''),
    alias: String(c.alias ?? ''),
    type: String(c.type ?? ''),
  }))
}
