/**
 * 本地 HTTP 治理基线（WP6 / D-274）。
 *
 * 验收要求：三套 Node 服务共用统一安全中间件，DNS-rebinding 与无 token 拒绝覆盖率 100%。
 * 这里钉住：
 * 1. `src/core/localHttp.ts` 的纯判断（Host/Origin/令牌/健康载荷）与监听/关闭生命周期；
 * 2. 三条服务源码确实复用这套基础件（不是各写各的）；
 * 3. 面板与只读 API 真起服务时的 Host 伪造 / Origin 伪造 / 缺 token；MCP HTTP 的两项在
 *    `test/mcp-http.test.ts`，面板与 API 的其余既有边界在各自测试文件。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, request as httpRequest } from 'node:http'
import { readFileSync } from 'node:fs'

const HOME = mkdtempSync(join(tmpdir(), 'weflow-local-http-'))
process.env.HOME = HOME
process.env.USERPROFILE = HOME

const {
  allowedLoopbackHostsFor,
  allowedLoopbackOriginsFor,
  assertLoopbackBindHost,
  bearerToken,
  checkLocalRequest,
  closeHttpServer,
  healthPayload,
  installGracefulShutdown,
  isLoopbackBindHost,
  listenOnLoopback,
  timingSafeTokenMatches,
  writeJson,
} = await import('../src/core/localHttp.js')

// ---------------------------------------------------------------- 纯判断

test('Host/Origin 边界：伪造 Host 与 Origin 都 403；缺 Origin 留给非浏览器客户端', () => {
  const boundary = {
    allowedHosts: ['127.0.0.1:8766', 'localhost:8766'],
    allowedOrigins: ['http://127.0.0.1:8766', 'http://localhost:8766'],
  }
  const check = (headers: Record<string, string>) => checkLocalRequest({ headers }, boundary)

  assert.deepEqual(check({ host: '127.0.0.1:8766' }), { ok: true, host: '127.0.0.1:8766' })
  assert.deepEqual(check({ host: 'localhost:8766', origin: 'http://localhost:8766' }),
    { ok: true, host: 'localhost:8766', origin: 'http://localhost:8766' })

  const badHost = check({ host: 'rebind.attacker.example:8766' })
  assert.equal(badHost.ok, false)
  assert.equal(!badHost.ok && badHost.status, 403)
  assert.equal(!badHost.ok && badHost.code, 'BAD_HOST')
  // 缺 Host 也要拒：Host 是 DNS rebinding 防御的主判据，不能"没有就放行"
  assert.equal(!check({}).ok, true)

  const badOrigin = check({ host: '127.0.0.1:8766', origin: 'https://evil.example' })
  assert.equal(badOrigin.ok, false)
  assert.equal(!badOrigin.ok && badOrigin.code, 'BAD_ORIGIN')
  // 缺 Origin 放行（curl / Electron file://）；空串按缺省处理
  assert.equal(check({ host: '127.0.0.1:8766' }).ok, true)
  assert.equal(check({ host: '127.0.0.1:8766', origin: '' }).ok, true)
})

test('回环地址白名单：三种本机写法都接受，非回环绑定前就抛', () => {
  assert.deepEqual(allowedLoopbackHostsFor(8766).sort(),
    ['127.0.0.1:8766', '[::1]:8766', 'localhost:8766'].sort())
  assert.deepEqual(allowedLoopbackOriginsFor(8766).sort(),
    ['http://127.0.0.1:8766', 'http://[::1]:8766', 'http://localhost:8766'].sort())
  for (const host of ['127.0.0.1', 'localhost', '::1']) {
    assert.equal(isLoopbackBindHost(host), true)
    assert.doesNotThrow(() => assertLoopbackBindHost(host))
  }
  for (const host of ['0.0.0.0', '192.168.1.5', '::', '10.0.0.1', 'example.com']) {
    assert.equal(isLoopbackBindHost(host), false)
    assert.throws(() => assertLoopbackBindHost(host), /只允许绑定回环地址/)
  }
})

test('令牌/健康载荷：常量时间比较与 Bearer 提取', () => {
  assert.equal(timingSafeTokenMatches('a'.repeat(32), 'a'.repeat(32)), true)
  assert.equal(timingSafeTokenMatches('a'.repeat(32), 'a'.repeat(31) + 'b'), false)
  assert.equal(timingSafeTokenMatches('a'.repeat(32), 'short'), false)
  assert.equal(timingSafeTokenMatches('a'.repeat(32), undefined), false)
  assert.equal(timingSafeTokenMatches('', ''), false)

  assert.equal(bearerToken({ headers: { authorization: 'Bearer abc' } }), 'abc')
  assert.equal(bearerToken({ headers: { authorization: 'bearer   abc ' } }), 'abc')
  assert.equal(bearerToken({ headers: { authorization: 'Basic abc' } }), undefined)
  assert.equal(bearerToken({ headers: {} }), undefined)

  const health = healthPayload('weflow-cli-api', { version: '1.0.0', routes: [] })
  assert.equal(health.ok, true)
  assert.equal(health.service, 'weflow-cli-api')
  assert.equal(health.version, '1.0.0')
})

// ---------------------------------------------------------------- 监听与关闭

test('listenOnLoopback：端口 0 返回实际端口；端口被占给出可读报错；非回环拒绝监听', async () => {
  assert.throws(() => listenOnLoopback(createServer(), { host: '0.0.0.0', port: 0 }),
    /只允许绑定回环地址/)

  const first = createServer()
  const port = await listenOnLoopback(first, { host: '127.0.0.1', port: 0, label: '测试服务' })
  assert.ok(port > 0)
  try {
    const second = createServer()
    await assert.rejects(
      () => listenOnLoopback(second, { host: '127.0.0.1', port, label: '测试服务' }),
      (error: any) => {
        assert.match(error.message, /测试服务端口/)
        assert.match(error.message, /已被占用/)
        assert.match(error.message, /--port/)
        return true
      },
    )
  } finally {
    await new Promise<void>((resolve) => first.close(() => resolve()))
  }
})

test('writeJson 统一带 no-store 与 nosniff，且不覆盖已发送响应', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/twice') {
      writeJson(res, 200, { ok: true })
      writeJson(res, 500, { ok: false })
      return
    }
    writeJson(res, 403, { ok: false, code: 'BAD_HOST' })
  })
  const port = await listenOnLoopback(server, { host: '127.0.0.1', port: 0 })
  try {
    const first = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(first.status, 403)
    assert.equal(first.headers.get('cache-control'), 'no-store')
    assert.equal(first.headers.get('x-content-type-options'), 'nosniff')
    assert.match(first.headers.get('content-type') ?? '', /application\/json/)
    assert.deepEqual(await first.json(), { ok: false, code: 'BAD_HOST' })

    const twice = await fetch(`http://127.0.0.1:${port}/twice`)
    assert.equal(twice.status, 200)
    assert.deepEqual(await twice.json(), { ok: true })
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('installGracefulShutdown：只处理第一次信号，收尾后自动摘掉监听器', async () => {
  const before = process.listenerCount('SIGINT')
  let stops = 0
  let signalsSeen: string[] = []
  const done = new Promise<void>((resolve) => {
    installGracefulShutdown(async () => {
      stops += 1
      await new Promise((r) => setTimeout(r, 5))
      resolve()
    }, { signals: ['SIGINT'], onSignal: (signal) => signalsSeen.push(signal) })
  })
  assert.equal(process.listenerCount('SIGINT'), before + 1)
  // 直接 emit，不向进程发真实信号（测试进程还要继续跑）
  process.emit('SIGINT')
  process.emit('SIGINT')
  await done
  // 等 finally 的 dispose 跑完
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(stops, 1, '重复信号不能让收尾并发跑两遍')
  assert.deepEqual(signalsSeen, ['SIGINT'])
  assert.equal(process.listenerCount('SIGINT'), before, '收尾后监听器要摘掉，避免越堆越多')
})

test('installGracefulShutdown：收尾期间重复信号交给 onRepeat（由调用方决定强制退出）', async () => {
  const before = process.listenerCount('SIGINT')
  let repeats = 0
  const done = new Promise<void>((resolve) => {
    installGracefulShutdown(async () => {
      await new Promise((r) => setTimeout(r, 10))
      resolve()
    }, { signals: ['SIGINT'], onRepeat: () => { repeats += 1 } })
  })
  process.emit('SIGINT')
  process.emit('SIGINT')
  await done
  await new Promise((r) => setTimeout(r, 15))
  assert.equal(repeats, 1)
  assert.equal(process.listenerCount('SIGINT'), before)
})

test('closeHttpServer：有未结束连接时也在超时内返回（MCP SSE/keep-alive 不挂死关闭）', async () => {
  const net = await import('node:net')
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(': open\n\n')
  })
  const port = await listenOnLoopback(server, { host: '127.0.0.1', port: 0 })
  const socket = net.connect(port, '127.0.0.1')
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('error', reject)
  })
  socket.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAccept: text/event-stream\r\n\r\n`)
  await new Promise((r) => setTimeout(r, 20))
  const started = Date.now()
  await closeHttpServer(server, 200)
  assert.ok(Date.now() - started < 1500, 'closeHttpServer 必须有界返回，不能等待长连接自然结束')
  socket.destroy()
})

// ---------------------------------------------------------------- 三条服务复用同一套基础件

test('三套 Node HTTP 服务都 import 并调用同一套共享治理件（不是各写各的）', () => {
  for (const file of ['src/panel/server.ts', 'src/services/httpApi.ts', 'mcp-server/http.ts']) {
    const src = readFileSync(join(process.cwd(), file), 'utf8')
    assert.match(src, /from ['"](?:\.\.\/)*core\/localHttp(?:\.js)?['"]|from ['"]\.\.\/src\/core\/localHttp\.js['"]/,
      `${file} 应当从 src/core/localHttp 引入共享治理件`)
    assert.match(src, /checkLocalRequest\(/, `${file} 应当使用共享的 Host/Origin 判定`)
    assert.match(src, /listenOnLoopback\(/, `${file} 应当使用共享的回环监听`)
    assert.match(src, /closeHttpServer\(/, `${file} 应当使用共享的有界关闭（长连接不挂死退出）`)
  }
  // `httpConfig.ts` 里的纯判定仍是单一来源，localHttp 只是转出与扩展
  const cfg = readFileSync(join(process.cwd(), 'mcp-server/httpConfig.ts'), 'utf8')
  assert.match(cfg, /export function isAuthorized/)
  assert.match(cfg, /export function allowedHostsFor/)
})

// ---------------------------------------------------------------- 真服务：Host 伪造 / 缺 token

function rawRequest(port: number, path: string, headers: Record<string, string>, method = 'GET'): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('面板：伪造 Host 即使用正确 token 也 403；缺 token 401；Origin 伪造仍是 ORIGIN_DENIED', async () => {
  const { startPanelServer } = await import('../src/panel/server.js')
  const stub: any = {
    isChannelActive: () => false,
    quotaState: () => ({ used: 0, limit: 100 }),
    recentTrace: () => undefined,
    memorySnapshot: () => ({ facts: [], summary: '', workingTurns: 0, saveError: '' }),
    ask: async () => ({ status: 'replied', text: '收到' }),
  }
  const server = await startPanelServer({ service: stub, memoryBucket: 'wxid_me', channel: 'local', port: 0 })
  const token = server.endpoint.token
  const auth = { authorization: `Bearer ${token}` }
  try {
    const evilHost = await rawRequest(server.port, '/api/status', { ...auth, host: 'rebind.attacker.example:8766' })
    assert.equal(evilHost.status, 403)
    assert.equal(JSON.parse(evilHost.body).code, 'HOST_DENIED')

    const noToken = await rawRequest(server.port, '/api/status', { host: `127.0.0.1:${server.port}` })
    assert.equal(noToken.status, 401)
    assert.equal(JSON.parse(noToken.body).code, 'UNAUTHORIZED')

    const evilOrigin = await rawRequest(server.port, '/api/status', {
      ...auth, host: `127.0.0.1:${server.port}`, origin: 'https://evil.example',
    })
    assert.equal(evilOrigin.status, 403)
    assert.equal(JSON.parse(evilOrigin.body).code, 'ORIGIN_DENIED')

    const local = await rawRequest(server.port, '/api/status', {
      ...auth, host: `localhost:${server.port}`, origin: `http://localhost:${server.port}`,
    })
    assert.equal(local.status, 200)
    assert.equal(JSON.parse(local.body).ok, true)
  } finally {
    await server.close()
  }
})

test('只读 API：伪造 Host 403、缺 token 401、Origin 伪造 403（与面板/MCP 同一套错误码）', async () => {
  const { startApiServer } = await import('../src/services/httpApi.js')
  const TOKEN = 'local-http-test-token-0123456789'
  const server = await startApiServer(
    { host: '127.0.0.1', port: 0, token: TOKEN },
    {
      svc: { listSessions: async () => [], getMessagesInRange: async () => [] } as any,
      runPython: (async () => ({ ok: true, data: { messages: [] } })) as any,
      resolveTalker: async () => 'wxid_x',
      version: '9.9.9',
    },
  )
  const auth = { authorization: `Bearer ${TOKEN}` }
  try {
    const evilHost = await rawRequest(server.port, '/api/v1/health', { ...auth, host: 'rebind.attacker.example' })
    assert.equal(evilHost.status, 403)
    assert.equal(JSON.parse(evilHost.body).code, 'BAD_HOST')

    const noToken = await rawRequest(server.port, '/api/v1/health', { host: `127.0.0.1:${server.port}` })
    assert.equal(noToken.status, 401)
    assert.equal(JSON.parse(noToken.body).code, 'UNAUTHORIZED')

    const evilOrigin = await rawRequest(server.port, '/api/v1/health', {
      ...auth, host: `127.0.0.1:${server.port}`, origin: 'https://evil.example',
    })
    assert.equal(evilOrigin.status, 403)
    assert.equal(JSON.parse(evilOrigin.body).code, 'BAD_ORIGIN')

    const ok = await rawRequest(server.port, '/api/v1/health', { ...auth, host: `127.0.0.1:${server.port}` })
    assert.equal(ok.status, 200)
    const body = JSON.parse(ok.body)
    assert.equal(body.ok, true)
    assert.equal(body.success, true)
    assert.equal(body.service, 'weflow-cli-api')
  } finally {
    await server.close()
  }
})
