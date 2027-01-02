/**
 * 助手的**工具声明表**（方向 5 第三刀：从 assistantTools 这个 god-file 里分出来）。
 *
 * 这里只有声明，没有实现：`ToolDef` 类型 + `TOOL_DEFS` 数组。实现在 assistantTools 的
 * `executeTool`，两者由 `test/tool-registry.test.ts` 钉住"声明↔实现双向一致"。
 *
 * 分出来的理由：声明表是**给模型看的接口**，改它（增删工具、改描述与参数）与改实现
 * 是两种不同的改动，混在一个 3000 行文件里每次都要翻半天。
 */

export interface ToolDef {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export const TOOL_DEFS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'list_sessions',
      description: '列出用户最近的微信聊天会话(显示名+最后一条消息摘要)。用于了解用户最近在和谁聊天。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '返回条数, 默认15' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_messages',
      description: '读取用户与某位联系人的聊天记录。默认给最近若干条；'
        + '问**某一天或某段时间**时给 since/until —— 不给的话久远的日子按条数是取不到的。'
        + '**用户说"最近/这几天"就直接用默认，不要反问他要具体日期**：不给 since 就是最近若干条，'
        + '这已经是能回答的；宁可先给这些内容再问要不要往前翻。'
        + '联系人名用会话里出现的显示名。',
      parameters: {
        type: 'object',
        properties: {
          contact: { type: 'string', description: '联系人显示名或备注名' },
          limit: { type: 'number', description: '消息条数, 默认20, 上限50' },
          since: { type: 'string', description: '起点：2026-09-16 或相对写法 30m / 12h / 3d / 2w' },
          until: { type: 'string', description: '终点（含当天）：2026-09-16' },
        },
        required: ['contact'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'look_at_image',
      description: '看一张图片（把图片本身交给模型看，不只是"这里有一张图"）。'
        + '看聊天记录里的图：`image` 填 get_messages 输出里 `[图片 #1234]` 的编号，`contact` 给会话。'
        + '看**本轮来信自带**的图：`image` 填 `#信1`（只有来信带图时才会出现这个句柄），不用 contact。'
        + '一轮最多看两张；隐私模式为 strict 时不可用（图片不出发本机）。',
      parameters: {
        type: 'object',
        properties: {
          contact: { type: 'string', description: '聊天记录那条路：这张图所在会话的联系人显示名（#信N 不需要）' },
          image: { type: 'string', description: '[图片 #N] 的编号 N，或来信图片的 #信N' },
        },
        required: ['image'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_favorites',
      description: '搜索用户的微信收藏(主要是收藏的公众号文章)；**不给关键词就是最近收藏了什么**。',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '搜索关键词' },
          limit: { type: 'number', description: '返回条数, 默认8' },
        },
              },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_favorite',
      description: '读取一篇收藏文章的正文内容。先用 search_favorites 或按关键词找到文章标题, 再用标题关键词调本工具抓取正文。适合「这篇文章讲了啥」「总结第一篇」类问题。',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '文章标题中的关键词' },
          max_chars: { type: 'number', description: '返回正文字数上限, 默认3000' },
        },
        required: ['keyword'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_daily_report',
      description: '获取公众号日报: 推送了哪些文章(标题/来源/分类/AI摘要)。'
        + '适合「今天/某天公众号推了什么」「最近有哪些AI文章」「搜一下关于X的文章」类问题。'
        + '**给 date 就是那一天的；不给 date 只给关键词/分类就是跨日期搜**（默认最近 7 天，用 days 调）。'
        + '要当天那份**人读的日报正文**（不是条目清单）加 full。'
        // **别让它变成万能工具**（EXP-033）：本地有 394 天日报时，一个与本工具无关的追问
        // 也会让模型 0/3 都去调它；把日报数据移走则 3/3 不调。见下句。
        + '**只在用户问「公众号/日报里有什么」时用**——不要用它回答某个概念或技术'
        + '「是什么/怎么用」（那是 search_knowledge / search_semantic 的活），'
        + '也不要拿它给别的话题凑材料。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: '日期 YYYY-MM-DD。**省略 = 只给最新一期那一天**'
            + '（不是"多天合起来"）。要跨多天用 days 参数，一次就够——'
            + '**不要为了凑天数重复调多次，每次都只会拿到同一期**' },
          topic: { type: 'string', description: '分类过滤: AI | 学术 | 新闻 | 文学 | 投资' },
          keyword: { type: 'string', description: '标题/摘要/来源关键词。不给 date 时跨日期搜' },
          days: { type: 'number', description: '跨日期搜的时间窗(天), 默认 7, 上限 60' },
          full: { type: 'boolean', description: '返回当天日报的正文（人读的那份），而不是条目清单' },
          max_chars: { type: 'number', description: 'full 时正文上限, 默认 3000, 上限 6000' },
          limit: { type: 'number', description: '返回条数, 默认15' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_article',
      description: '读一篇公众号日报文章的**全文**。参数是「日期-标题」形式的来源标识——'
        + '`search_knowledge` 返回的「这一页的原文来源」列表里的名字就是这个格式，'
        + '用它就能从概念页下钻到原文。'
        + '**只给日期或只给标题都定位不到**；同一标题命中多篇时会把候选全列出来，不替你挑。',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', description: '来源标识，形如 `2026-03-26-文章标题`'
            + '（概念页「## 来源」段里的写法）' },
          max_chars: { type: 'number', description: '正文上限, 默认 4000, 上限 12000' },
        },
        required: ['source'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'trace_concepts',
      description: '查两个概念在知识库里**是怎么关联起来的**：沿概念页的「相关概念」链接找一条最短路径。'
        + '适合「A 和 B 有什么关系」「这两个概念怎么连上的」这类问题。'
        + 'N 跳内找不到会明说——那不等于没有关联，只是链更长（可加 max_hops）。',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: '起点概念名（概念页文件名，不带 .md）' },
          to: { type: 'string', description: '终点概念名' },
          max_hops: { type: 'number', description: '最多走几跳, 默认 3, 上限 5' },
        },
        required: ['from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'concept_bridges',
      description: '找两个概念之间的**共同相关概念**（桥接）：同时能连到两边的那些。'
        + '与 `trace_concepts` 的分工——那个给一条路径，这个给「它们共享哪些邻居」。'
        + '适合「A 和 B 有什么共同的相关概念」「什么东西同时连到这两个」。'
        + '没有共同邻居时会明说，且不等于两者无关（可能只是路径更长）。',
      parameters: {
        type: 'object',
        properties: {
          a: { type: 'string', description: '概念 A 的名字（概念页文件名，不带 .md）' },
          b: { type: 'string', description: '概念 B 的名字' },
          max_hops: { type: 'number', description: '两边各走几跳, 默认 2, 上限 3' },
        },
        required: ['a', 'b'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_sns',
      description: '查看用户朋友圈: 最新动态、统计概览、谁发得最多、某条动态的评论点赞、或某条动态有几张图几个视频。'
        + '适合「朋友圈最近发了啥」「谁常发朋友圈」「这条动态下面聊了什么」类问题。',
      parameters: {
        type: 'object',
        properties: {
          mode: { type: 'string', description: 'timeline (最新动态) / stats (统计) / users (谁发得最多) / comments (某条动态的评论点赞) / media (某条动态的图片视频概况), 默认 timeline' },
          limit: { type: 'number', description: 'timeline 模式条数, 默认10；comments 模式最多几条评论' },
          tid: { type: 'string', description: 'comments / media 模式的动态 id（timeline 模式的结果里有）；不给则用最新一条' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_weread',
      description: '查看用户微信读书数据。mode: shelf(书架) | notebooks(有笔记的书) | search(按书名搜) '
        + '| stats(近期阅读时长) | book(某本书详情+我的进度) | review(某本书的热门书评) '
        + '| discover(推荐/相似书) | profile(累计阅读画像)。适合「我在读什么书」「某本书讲什么」「读了多少」类问题。'
        + 'book / review 需要先用 search 拿到 book_id。',
      parameters: {
        type: 'object',
        properties: {
          mode: { type: 'string', description: 'shelf | notebooks | search | stats | book | review | discover | profile, 默认 shelf' },
          keyword: { type: 'string', description: 'search 模式的书名关键词' },
          book_id: { type: 'string', description: 'book / review 模式的书籍 id（search 或 shelf 的结果里有）' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_todos',
      description: '查看用户从聊天记录提取的待办任务清单(含优先级和截止时间)。适合「我最近有什么待办」「有什么紧急的事」类问题。'
        + '每条后面方括号里的 id 用来改某一条的状态（set_todo_status 需要它）。按紧急度分组看用 group_by。',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', description: 'pending | done, 默认 pending' },
          group_by: { type: 'string', description: '传 urgency 就按紧急度分组列出' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_messages',
      description: '按关键词检索本地聊天记录（跨会话、可按时间与类型过滤），返回会话名、时间与命中片段。'
        + '覆盖的是**微信自带全文索引**（实测约 74% 的消息；纯图片/语音/视频/文件的内容不在其中），'
        + '返回体会带 coverage 说明实际覆盖了多少。'
        + '和 search_chats 的分工：那条是"想不起原话、让判断模型猜词"；这条是你**已经知道要找什么**，'
        + '只做字面匹配、纯本地、不出网。适合"谁提过这个客户""那周说过交付时间吗"。'
        + '默认只回片段；要正文传 with_text，要看是不是图片/文件传 with_media。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '关键词，空格分隔表示 OR（如"部署 上线"）' },
          since: { type: 'string', description: '起点：2026-01-01 或相对写法 30d / 12h / 2w' },
          until: { type: 'string', description: '终点（含当天）：2026-01-01' },
          scope: {
            type: 'string',
            enum: ['all', 'chatroom', 'private', 'official'],
            description: '只搜某一类：all（默认）/ chatroom 群聊 / private 单聊 / official 公众号',
          },
          talker: { type: 'string', description: '只在这几个会话里找：显示名或 id 的子串，多个用逗号分隔' },
          limit: { type: 'number', description: '最多返回几条，默认 20，上限 50' },
          with_text: { type: 'boolean', description: '返回正文（每条截断到 1500 字），默认只给片段' },
          with_media: { type: 'boolean', description: '额外判断这条是图片/视频/文件/链接（只报类型）' },
          expand_forward: { type: 'boolean', description: '合并转发给出条目与预览（嵌套展开有上限）' },
          build_index: { type: 'boolean', description: '重建本地补充索引（覆盖纯媒体与文件；首次约数秒）' },
          all: { type: 'boolean', description: '所有关键词都要命中（默认任一命中即可）' },
          sort: { type: 'string', enum: ['time', 'relevance'], description: 'time=按时间倒序（默认）| relevance=按命中词数' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_chats',
      description: '在**聊天记录**里检索「在哪聊过某件事」，按字面词匹配。适合「上次说的那个部署方案是在哪聊的」。'
        + '（知识库用 search_knowledge；助手记得的关于你的事用 search_memory）'
        + '「谁提过这个客户」这类问题。它只匹配字面词（同义改写要靠别的路子），所以问题描述得具体些。'
        + '代价：会把你的问题与候选词发给判断模型（不发聊天正文），约 1-2 秒。',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: '要找的事，用自然语言描述' },
          per_card: { type: 'number', description: '每个会话最多回几条消息，默认 3' },
          confirm: {
            type: 'boolean',
            description: '仅当用户**明确同意**这个工具会把内容发出去时才传 true。不传或传 false 时只返回预览（要发什么、发给谁），零出境。',
          },
        },
        required: ['question'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_reply',
      description: '帮用户**起草**一条回复（只产出候选文本，绝不替他发送）。适合「帮我回老王那句话」'
        + '「这条怎么回」。会先判断对方要什么、该不该给实质内容、风险多高，再给几条候选。'
        + '涉及钱或风险很高时**不给草稿**，只说明风险与该先确认什么——别把这种情况当失败。'
        + '（想看对方写了什么用 get_messages；想知道谁在等用 who_owes_reply。）'
        + '代价：要把这段对话发给判断模型与生成模型（两个云端模型），约几秒；'
        + '**外部机器调用（MCP）不带 confirm 时只返回预览**（发多少字符给谁），不实际出境。',
      parameters: {
        type: 'object',
        properties: {
          contact: { type: 'string', description: '给谁起草（联系人名，和 get_messages 一样解析）' },
          count: { type: 'number', description: '要几条候选，默认 3（最多 5）' },
          confirm: {
            type: 'boolean',
            description: '仅当用户**明确同意**把这段对话发给两个云端模型时才传 true。'
              + '不传或传 false 时只返回预览（多少条消息、多少字符、发给哪两个模型），零出境。',
          },
        },
        required: ['contact'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'who_owes_reply',
      description: '看看谁在等你回话（对方说完就没下文的那种）。适合「我有没有漏回谁的消息」。'
        + '代价：逐会话问一次判断模型，可能要几十秒；只报谁在等，不回正文。',
      parameters: {
        type: 'object',
        properties: {
          days: { type: 'number', description: '只看最近多少天有动静的会话，默认 14' },
          confirm: {
            type: 'boolean',
            description: '仅当用户**明确同意**这个工具会把内容发出去时才传 true。不传或传 false 时只返回预览（要发什么、发给谁），零出境。',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_semantic',
      description: '按**意思**找聊天记录（语义/同义检索），而 search_chats 只匹配字面词——'
        + '想不起原话、只记得大意时用它。'
        + '「上次说的那个部署方案是在哪聊的」用 search_chats；「和钱有关的讨论」这种同义改写用这条。'
        + '代价：查询词会发给阿里云百炼做嵌入、候选片段会发给判断模型重排（都是仓库既有的云端路径），'
        + '需要先建过索引（weflow-cli search-index）。'
        + '用户要「正文 / 具体内容」时传 with_text: true（每条约 1500 字，比片段长得多）。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '要找的意思，用自然语言描述' },
          line: {
            type: 'string',
            description: '搜哪一条知识库：wiki=公众号文章线与聊天记录里的文章（默认）、'
              + 'chat=你的微信聊天记录、all=两条都搜。**默认只搜 wiki**，'
              + '问"我们聊过什么"「上次说的那个」这类一定要给 chat 或 all，否则会搜不到。',
          },
          top_k: { type: 'number', description: '要几条，默认 8，上限 20' },
          with_text: {
            type: 'boolean',
            description: '用户**明确要正文/具体内容**时传 true：每条会带回本地正文'
              + '（约 1500 字/条，比默认片段长得多，注意上下文占用）。默认 false 只给标题＋片段。',
          },
          confirm: {
            type: 'boolean',
            description: '仅当用户**明确同意**这个工具会把内容发出去时才传 true。不传或传 false 时只返回预览（要发什么、发给谁），零出境。',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'export_chat',
      description: '把某个人的聊天记录导出成 HTML（含图片），落到 output/exports/ 下。'
        + '适合「帮我把和某某的聊天导出备份一下」。**会写文件**：每次新建一个带时间戳的目录，绝不覆盖已有的，'
        + '路径也不是你给而是固定的。',
      parameters: {
        type: 'object',
        properties: {
          contact: { type: 'string', description: '联系人显示名或备注名' },
          limit: { type: 'number', description: '最多导出多少条，默认 500，上限 5000' },
          format: { type: 'string', description: 'html(默认,含图片) / txt / json / excel' },
        },
        required: ['contact'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_knowledge',
      description: '搜索**本地知识库**的概念页（公众号文章沉淀的是一条线、你自己的微信对话沉淀的是另一条），'
        + '适合查概念解释、找之前整理过的知识。**默认只搜文章那条线**，`line` 可以换成聊天那条或两条都搜。'
        + '**返回时会一并给出这一页连到的相关概念（每个一句定义）**——可以顺着它们再用本工具逐跳查下去，'
        + '这样一次追问能走开一小块知识，而不是停在一个孤立页面上。'
        + '（聊天里说过什么用 search_chats；助手记得的关于你的事用 search_memory）'
        + '**外部机器调用（MCP）**：本地概念页没命中且配置了 `dashscopeApiKey` 时，语义兜底会把查询词发给阿里云百炼'
        + '（dashscope）；不传 `confirm: true` 时**不发起**，只返回本地结果并说明会发什么。本机助手路径不需要这一步。',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '概念名或关键词, 如 RAG、Agent' },
          line: {
            type: 'string',
            description: '搜哪一条知识库：wiki=公众号文章沉淀的概念（默认）、'
              + 'chat=你自己的微信对话沉淀的概念、all=两条都搜。'
              + '**默认只搜 wiki**；问"我们聊过的某个概念"要给 chat 或 all。'
              + '同一个概念名两条线可能各有一张页（那是设计），返回里会指明给的是哪一条。',
          },
          depth: { type: 'integer', description: '沿「相关概念」走几跳：默认 1 只给直接邻居，2 能一次看到这个概念周围的生态（最多 3）' },
          confirm: {
            type: 'boolean',
            description: '仅当用户**明确同意**在本地概念页没命中时把查询词发给阿里云百炼做语义检索，才传 true。'
              + '不传或传 false 时不发起语义兜底（只查本地概念页），零出境。',
          },
        },
        required: ['keyword'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'answer_directly',
      description: '**当你判断这条消息不需要查任何本机数据、可以直接回答时，调用这个工具**。'
        + '它不执行查询，只是明确记录"我判断这条不用查"并给出一句理由。'
        + '在 tool_choice=required 的模式下，它是你的"直接回答"出口——用它代替空谈，'
        + '不要为了凑工具调用去调无关的查询工具。调用后请直接基于已有上下文给出最终答复。',
      parameters: {
        type: 'object',
        properties: { reason: { type: 'string', description: '为什么不需要查（一句话）' } },
        required: ['reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_stats',
      description: '本地数据总览：会话数、收藏总数、日报文章数与覆盖天数、主题分布、概念页数。'
        + '适合「我一共有多少数据」这类总览问题；单看公众号推送用 get_reading_stats。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_reading_stats',
      description: '**公众号**推送与日报处理的统计：哪些号发得多、哪些被日报处理得多。'
        + '适合"哪个号发得最多""日报处理了多少篇"这类问题。'
        // 原文写的是「回答"我最近都在读什么/哪个号发得最多"这类问题时用它」——
        // 而"我最近在读什么"**正是微信读书的问题**。2026-09-28 实测：用户问"我在读什么书"，
        // 模型抓住这一句用了它，返回一串公众号推送量（"发得最多的是红星新闻"），
        // 用户看到的就是一个答非所问的答复。工具没错，错在这句说明侵占了读书的问题空间。
        + '**它统计的是公众号推送与日报，不含读书数据**——"我在读什么书"那类问题不要用它。'
        + '**日报没在跑的时候它会直说**（那不是"没内容"）。',
      parameters: {
        type: 'object',
        properties: {
          days: { type: 'number', description: '统计最近多少天，默认 7，上限 90' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_memory',
      description: '搜索**助手记得的关于你的事**（此前对话里提取的长期事实：偏好、项目、关系）。'
        + '（聊天正文用 search_chats，整理过的知识用 search_knowledge）',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '搜索关键词' },
        },
        required: ['keyword'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_memory',
      description: '把关于用户的重要持久事实存入长期记忆(如偏好、项目背景、重要关系)。',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: '事实内容, 40字以内' },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_skills',
      description: '列出本机装好的技能包(名字+一句话说明+版本)。技能是一份说明文档,'
        + '用 read_skill 读它的正文再照着做；不要凭名字猜它怎么用。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '可选：按关键词过滤（匹配 id、名称、说明和触发词）' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_skill',
      description: '读取某个技能包的完整说明（SKILL.md 正文）。要用某个技能前先读它。'
        + 'id 用 list_skills 查到的那个。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '技能 id，如 wechat-article-extract' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_contacts',
      description: '列出通讯录里的联系人（显示名、备注、昵称）。**不含 wxid 等本机标识**，'
        + '只有能叫得出名字的人。'
        + '（要看最近跟谁聊过用 list_sessions；要按名字查某个会话的聊天用 get_messages）',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '按名字过滤（可省略）' },
          limit: { type: 'number', description: '最多几条, 默认 50, 上限 200' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_review',
      description: '读某一天的学习回顾（对当天日报文章做的二次整理：要点、联系、值得回看的）。'
        + '**与 get_daily_report 不是一回事**：那个是当天日报的原始条目清单，这个是复盘。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: '日期 YYYY-MM-DD，省略则取最近一份' },
          // **这个参数原来只在代码里读、描述里没写**（EXP-029 的静态审计发现）：
          // 模型不知道能传，于是永远用默认 3000——功能不可达，虽然不致命。
          max_chars: { type: 'number', description: '正文上限, 默认 3000, 上限 6000' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_concepts',
      description: '读知识库的两份总览索引（文章线、聊天线各一份）。这是**目录**，'
        + '用来回答"我的知识库里都有什么"；要按名字找**某一页**的内容用 search_knowledge。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '每份索引最多返回多少行, 默认 40' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_article',
      description: '抓取一篇公众号文章的正文（需要完整链接）。只接受 https 的 mp.weixin.qq.com 链接。'
        + '与 read_favorite 的区别：那个从你自己的收藏里找，这个由用户给出链接。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '公众号文章完整链接' },
          max_chars: { type: 'number', description: '正文上限, 默认 3000, 上限 6000' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_public',
      description: '在公开的公众号文章里按关键词搜标题与摘要（走第三方搜索页）。'
        + '只搜公开文章，搜不到你自己的收藏、聊天记录或知识库。',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '搜索词' },
          limit: { type: 'number', description: '最多几条, 默认 8, 上限 20' },
        },
        required: ['keyword'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_document',
      description: '读取本地文件的**内容**（按格式自动解析）：PDF、Word(.doc/.docx)、'
        + 'Excel(.xls/.xlsx)、PPT(.pptx)、HTML、以及纯文本/代码文件。'
        + '用户让你看某个文件的内容时用这个，'
        + '比 read_file 强——它能解析二进制格式。'
        + '**给 path（完整路径）或 name（只有文件名）二选一**：用户说"这个 pdf""他发的那个文件"、'
        + '你从 get_messages 里拿到 `[文件] xxx.pdf` 的文件名后，用 name 传文件名，'
        + '工具会自动去微信文件目录定位真实路径——不要自己猜路径。'
        + '走与 read_file 相同的权限：工作区外的文件要先 escalate(level=1) 解锁（只读）。长文档会截断。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '文件路径（绝对路径，或相对工作目录）' },
          name: { type: 'string', description: '只有文件名时传这个（如 figure (2).pdf），自动在微信文件目录定位' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: '通用网页搜索（Bing 公开搜索页，不是公众号搜索）。'
        + '查实时/外部的公开信息——新闻、资料、某个事实的出处——用这个；'
        + '搜自己的聊天/收藏/知识库用 search_chats / search_favorites / search_knowledge。'
        + '返回搜索结果的标题、链接与摘要。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索词' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'format_article',
      description: '把 Markdown 转成能直接粘进公众号编辑器的 HTML 片段（纯本地转换，不联网、不写文件）。'
        + '主题名用 list_themes 查。',
      parameters: {
        type: 'object',
        properties: {
          // 参数名保持 `content` —— 这个名字在 MCP 那条路上已经被外部客户端用了，
          // 改名的代价是别人的调用直接失效（工具名不变、参数变了，最难查的那种坏法）
          content: { type: 'string', description: '要排版的 Markdown 正文' },
          theme: { type: 'string', description: '主题名（省略用 default）' },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_themes',
      description: '列出可用的公众号排版主题（配合 format_article 用）。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lint_wiki',
      description: '知识库体检：断链、孤儿页、空页、同名页。**只读**，不改任何页。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_skills',
      description: '技能体检：报出读不出来的 SKILL.md、跨目录同名、id 不合规范、被禁用的技能。'
        + '与 list_skills 的区别：那个是清单，这个是**问题清单**。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_todo_status',
      description: '把一条待办标记为已完成 / 取消完成。**不能删除待办、不能新增**。'
        + '要精确指到那一条：优先用 get_todos 给出的 id；也可以给一段任务文字，'
        + '但**匹配到零条或多条都会被拒绝**（猜错条目比拒绝更糟）。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '待办 id（get_todos 输出里的那个）' },
          task: { type: 'string', description: '或用任务文字精确匹配（必须唯一）' },
          status: { type: 'string', description: 'done = 已完成, pending = 取消完成' },
        },
        required: ['status'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'escalate',
      description: '自主提升本会话的文件权限。level=1 解锁"只读访问工作区外任意路径"（AI 自己提权，'
        + '用户口头要求读某处文件时用它）；level=0 收回，回到安全范围。'
        + '**上限是 1**：L2（工作区外写入/执行命令）是白名单人工配置，不通过本工具开放，别试图提更高。',
      parameters: {
        type: 'object',
        properties: {
          level: { type: 'number', description: '1 = 解锁只读跨目录；0 = 收回。不要传 2。' },
        },
        required: ['level'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: '读取本机一个文本文件的原文（只读）。L0 默认只能读安全范围内（包目录 / 数据目录 / 工作目录）；'
        + '用户让你读工作区外的文件时，先用 escalate(level=1) 自主解锁，再调本工具。'
        + '文件过大会截断。没有写文件的能力——那是 L2 白名单，不开放。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '文件路径（绝对路径，或相对工作目录）' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_topics',
      description: '列出用户的「专题」——围绕一件正在推进的事（比赛/论文/求职等）建立的本地空间；'
        + '返回 id、名称、状态、条数与当前未读数量。'
        + '用户问"我有哪些专题""我最近在忙的事"或想了解某个专题时先看这个；专题可跨聊天/公众号/收藏/待办。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'topic_scan',
      description: '扫描专题：从本地聊天 FTS/补充索引、公众号日报、收藏、待办里把新出现的内容关联进来。'
        + '增量去重（已关联或用户 dismiss 过的不再收），只在本地更新专题文件（<output_root>/topics/），不联网。'
        + '给 topic 只扫一个；不给则扫所有 active 专题。',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: '专题名或 id（省略 = 全部 active 专题）' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_topic',
      description: '读一个专题的内容：按时间倒序返回条目（来源 chat/article/todo/favorite、时间、标题、摘要、'
        + '关联原因 why）。只读，不改已读状态。'
        + '预览先读已有索引，未读可以重复出现。不要从未读数推断近期变化。用户明确要求更新时再用 topic_scan，它会写入本地专题文件。',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: '专题名或 id' },
          new_only: { type: 'boolean', description: '只看当前未读，重复预览保留未读' },
          limit: { type: 'number', description: '最多返回多少条（默认 30，上限 100）' },
        },
        required: ['topic'],
      },
    },
  },
]
