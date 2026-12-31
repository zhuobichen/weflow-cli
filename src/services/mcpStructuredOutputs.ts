/**
 * MCP 结构化结果试点（WF27-13）：`wechat.get_daily` 与 `wechat.get_topic`。
 *
 * 只做**增量**：旧客户端继续读 `content[0].text`（逐字不变）；这两个工具另外声明 `outputSchema`
 * 并在结果里带 `structuredContent`（MCP 2025-06-18+ / 2026-07-28 的 structured output 形态）。
 * 字段语义（成功 / 空 / 失败 / 来源 / 分页）写进 `docs/MCP.md` 的「结构化结果试点」一节，
 * 并由 `test/mcp-structured-results.test.ts` 钉住 —— 不在本文件的 schema 描述之外另写一份口径。
 */

export interface DailyStructuredOutput {
  schema: 'weflow-daily/v1'
  status: 'ok' | 'not_generated' | 'invalid_date'
  date: string
  resourceUri: string
  contentBytes: number
  hasSourceGap: boolean
  sourceGap: string
}

export interface TopicStructuredOutput {
  schema: 'weflow-topic/v1'
  status: 'ok' | 'empty' | 'not_found' | 'error'
  error: string
  topic: { id: string; name: string; topicStatus: string; lastScanAt: string }
  total: number
  newCount: number
  returned: number
  limit: number
  newOnly: boolean
  sources: Array<{ source: string; count: number }>
  items: Array<{ source: string; when: number; title: string; text: string; why: string; read: boolean }>
}

/** `wechat.get_daily` 的 outputSchema（JSON Schema；MCP tools/list 的 outputSchema 字段）。 */
export const GET_DAILY_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    schema: { type: 'string', const: 'weflow-daily/v1' },
    status: {
      type: 'string',
      enum: ['ok', 'not_generated', 'invalid_date'],
      description: 'ok=该日日报存在；not_generated=没有该日日报；invalid_date=date 参数非法',
    },
    date: { type: 'string', description: 'YYYY-MM-DD；invalid_date 时回显传入值（无则空串）' },
    resourceUri: {
      type: 'string',
      description: '已生成日报的 MCP 资源 URI（weflow://daily/<date>）；未生成/非法日期为空串（不返回本机路径）',
    },
    contentBytes: { type: 'integer', description: '返回正文文本的 UTF-8 字节数（未生成/非法日期为 0）' },
    hasSourceGap: { type: 'boolean', description: '来源是否有失败/未更新缺口（来自 .articles.json）' },
    sourceGap: { type: 'string', description: '缺口说明；无缺口为空串' },
  },
  required: ['schema', 'status', 'date', 'resourceUri', 'contentBytes', 'hasSourceGap', 'sourceGap'],
} as const

/** `wechat.get_topic` 的 outputSchema（JSON Schema）。 */
export const GET_TOPIC_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    schema: { type: 'string', const: 'weflow-topic/v1' },
    status: {
      type: 'string',
      enum: ['ok', 'empty', 'not_found', 'error'],
      description: 'ok=有返回条目；empty=专题存在但（按 new_only 过滤后）没有条目；not_found=专题不存在；error=参数缺失或读取失败',
    },
    error: { type: 'string', description: '失败原因摘要（成功时为空串；不含路径/wxid）' },
    topic: {
      type: 'object',
      description: '专题身份与状态（失败时各字段为空串）',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        topicStatus: { type: 'string' },
        lastScanAt: { type: 'string' },
      },
      required: ['id', 'name', 'topicStatus', 'lastScanAt'],
    },
    total: { type: 'integer', description: '专题内可见条目总数（不受 new_only/limit 影响）' },
    newCount: { type: 'integer', description: '专题未读条目数' },
    returned: { type: 'integer', description: 'items 实际返回条数' },
    limit: { type: 'integer', description: '本次 limit 上限（1-100，默认 30）' },
    newOnly: { type: 'boolean', description: '是否只返回未读（new_only=true）' },
    sources: {
      type: 'array',
      description: '当前过滤集（new_only 时仅未读）按来源计数，不受 limit 影响；按 count 降序、source 升序',
      items: {
        type: 'object',
        properties: { source: { type: 'string' }, count: { type: 'integer' } },
        required: ['source', 'count'],
      },
    },
    items: {
      type: 'array',
      description: '返回的条目（≤ limit；title≤60、text≤180 字符，与文本版同样截断；不含 ref/本机路径）',
      items: {
        type: 'object',
        properties: {
          source: { type: 'string' },
          when: { type: 'integer', description: 'unix 秒；未知为 0' },
          title: { type: 'string' },
          text: { type: 'string' },
          why: { type: 'string' },
          read: { type: 'boolean' },
        },
        required: ['source', 'when', 'title', 'text', 'why', 'read'],
      },
    },
  },
  required: ['schema', 'status', 'error', 'topic', 'total', 'newCount', 'returned', 'limit', 'newOnly', 'sources', 'items'],
} as const
