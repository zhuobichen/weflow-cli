/**
 * MCP 服务端 `instructions`（initialize 时交给客户端的用法说明，2026-12 调研 P0-1）。
 * 只写用法与边界，不写密钥/账号信息；客户端应把它当提示而非硬规则。
 */
export const MCP_SERVER_INSTRUCTIONS = [
  'weflow-cli MCP：读本机微信数据、公众号日报与个人知识库；默认只读优先，不主动发送消息。',
  '聊天：wechat.list_sessions / wechat.get_messages / wechat.search_messages / wechat.get_new_messages（带 cursor 的增量流）/ wechat.annual_report（年度结构化统计）；知识库：wechat.search_articles / wechat.get_daily / wechat.search_knowledge / wechat.get_concept；专题：wechat.list_topics / wechat.topic_scan / wechat.get_topic；附件：wechat.read_image / wechat.read_attachment；盘点与关系：wechat.storage_overview / bonds / promises / leads。',
  '会把用户文字发给云端模型的工具（wechat.who_owes_reply / search_chats / search_semantic / draft_reply / search_knowledge 的语义兜底）在 MCP 下默认只返回预览或本地结果：先向用户说明将外发什么，再显式传 confirm:true。wechat.search_knowledge 在本地概念页无命中且配置了 dashscopeApiKey 时会把查询词发给 dashscope 做语义检索；不传 confirm:true 时不发起（只查本地概念页并说明）。',
  '工具名默认 wechat.*；严格客户端可用启动参数 --tool-prefix <前缀> --tool-sep <.|_> 或环境变量 WEFLOW_MCP_TOOL_SEP=_ 切换（严格客户端要求 ^[a-zA-Z0-9_-]+$）。',
  '不要把 wxid、密钥、配置路径或聊天全文写进公开内容；查询结果里的本地路径也不应转述给用户。',
  '资源 weflow://daily/latest、weflow://daily/YYYY-MM-DD、weflow://vault/overview 是已生成在本机的只读文档入口。',
].join('\n')
