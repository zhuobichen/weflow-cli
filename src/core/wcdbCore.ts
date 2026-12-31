/**
 * WCDB 核心入口（WP4 拆分后）：对外仍导出 WcdbCore 与 getLastDllInitError。
 *
 * 实现按层在：
 * - ./wcdbBinding.ts  字段、DLL 加载/InitProtection、open/close、初始化与诊断
 * - ./wcdbQuery.ts    会话/消息/统计/查询
 * - ./wcdbMedia.ts    联系人/群/媒体流/头像/硬链接/游标
 * - ./wcdbCompat.ts   云端/SNS/触发器/消息修改
 */
import { WcdbCompat } from './wcdbCompat.js'

export { getLastDllInitError } from './wcdbBinding.js'

/** 对外的 WCDB 客户端；方法全部继承自上面四层。 */
export class WcdbCore extends WcdbCompat {}
