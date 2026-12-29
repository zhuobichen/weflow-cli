/**
 * The optional Windows companion owns SSH. The panel forwards no headers, user IDs,
 * history or credentials. Its caller chooses one of three operations, never a URL.
 */
const companion = 'http://127.0.0.1:6399'
type Operation = '/api/harness/status' | '/api/trace?view=harness' | '/api/ask'

async function call(path: Operation, text?: string) {
  const post = path === '/api/ask'
  const response = await fetch(companion + path, {
    method: post ? 'POST' : 'GET', redirect: 'error', credentials: 'omit',
    headers: post ? { 'Content-Type': 'application/json', Origin: companion } : {},
    body: post ? JSON.stringify({ text }) : undefined,
    signal: AbortSignal.timeout(post ? 265000 : path === '/api/harness/status' ? 3500 : 27000),
  })
  if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json') || !response.body) {
    await response.body?.cancel()
    throw new Error('Companion unavailable')
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 1048576) { await reader.cancel(); throw new Error('Oversize response') }
    chunks.push(Buffer.from(value))
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function remoteReady(): Promise<boolean> {
  const state = await call('/api/harness/status')
  return state?.ready === true && state.phase === 'ready'
}

export async function askRemote(text: string): Promise<string | null> {
  if (!await remoteReady()) return null
  const answer = await call('/api/ask', text)
  if (answer?.type !== 'answer' || typeof answer.text !== 'string' ||
      !answer.text.trim() || /^(?:❌|\(空回复\))/.test(answer.text.trim())) throw new Error('No answer')
  return answer.text
}

export async function remoteSummary(): Promise<string[]> {
  const data = await call('/api/trace?view=harness')
  if (data?.success !== true) throw new Error('No trace')
  const turn = data.turns?.[0]
  if (!turn) return []
  const lines: string[] = []
  const when = new Date(turn.at)
  if (Number.isFinite(when.getTime())) lines.push(when.toISOString())
  if (Number.isSafeInteger(turn.toolCalls)) lines.push('调用工具 × ' + turn.toolCalls)
  for (const step of (Array.isArray(turn.steps) ? turn.steps : []).slice(0, 100)) {
    if (step?.kind === 'tool' && typeof step.name === 'string' && /^[a-z][\w.-]{0,79}$/i.test(step.name))
      lines.push(step.name)
    else if (step?.kind === 'route') lines.push('判断请求类型')
    else if (step?.kind === 'guard') lines.push('检查回答')
    else if (step?.kind === 'note' && step.detail === '生成回答') lines.push('生成回答')
  }
  return lines
}
