// L2 宿主契约的单元补充：加载真实的 index.mjs，核对工具注册、路由鉴权、会话回放与资源释放。
// 共享假宿主由 try-together/testkit/contract.mjs 在 L2 再跑一遍；这里用可编程的假 ctx 覆盖协议细节。
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createServer} from 'node:http'
import {once} from 'node:events'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-tools') {
      return {url: new URL('./tests/helpers/dsh-tools-stub.mjs', import.meta.url).href, shortCircuit: true}
    }
    return nextResolve(specifier, context)
  },
})
const plugin = await import('./index.mjs')

function load(overrides = {}) {
  const tools = [], routes = [], sections = [], contexts = [], hooks = new Map(), cleanups = []
  const ctx = {
    systemPrompt: {section: s => sections.push(s), context: c => contexts.push(c)},
    on(event, handler) {
      hooks.set(event, [...(hooks.get(event) ?? []), handler])
    },
    effect(setup) {
      const cleanup = setup()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    tools: {register(tool) {tools.push(tool); return () => {}}},
    webServer: {register(route) {routes.push(route); return () => {}}},
    ...overrides,
  }
  plugin.apply(ctx)
  return {ctx, tools, routes, sections, contexts, hooks, cleanups}
}

async function post(route, body, headers = {}) {
  let status = 200
  let payload = ''
  const responseHeaders = {}
  const request = {
    method: 'POST',
    headers: {'x-ka-writing': '1', ...headers},
    setEncoding() {},
    async *[Symbol.asyncIterator]() {
      yield typeof body === 'string' ? body : JSON.stringify(body)
    },
  }
  const response = {
    setHeader(name, value) {responseHeaders[name.toLowerCase()] = value},
    writeHead(code, extra) {status = code; Object.assign(responseHeaders, extra ?? {}); return this},
    end(data) {if (data !== undefined) payload += typeof data === 'string' ? data : Buffer.from(data).toString(); return this},
  }
  await route.handler(request, response)
  return {status, headers: responseHeaders, body: payload ? JSON.parse(payload) : undefined}
}

test('apply 常驻注册唯一的 writing_editor、写作提示与视图上下文', () => {
  assert.equal(plugin.name, 'dsh-writing')
  for (const service of ['webServer', 'workspaceFiles', 'fs', 'workingDirectory', 'tools', 'sessions', 'systemPrompt'])
    assert.ok(plugin.inject.includes(service), service)

  const {tools, sections, contexts} = load()
  assert.equal(tools.length, 1)
  const tool = tools[0]
  assert.equal(tool.name, 'writing_editor')
  assert.equal(tool.host, 'independent')
  assert.deepEqual(tool.parameters.action.enum, ['open', 'create', 'state', 'longText', 'reveal', 'replace', 'undo', 'redo', 'close'])
  assert.equal(tool.parameters.action.required, true)
  for (const removed of ['read', 'find', 'blank', 'fill', 'append']) assert.ok(!(removed in tool.parameters), removed)
  for (const name of ['path', 'target', 'query', 'paragraph', 'occurrence', 'offset', 'mode', 'text'])
    assert.ok(name in tool.parameters, name)
  assert.deepEqual(tool.parameters.mode.enum, ['before', 'after', 'replace'])
  assert.match(tool.description, /only for workspace \.md\/\.txt writing collaboration/)
  assert.match(tool.description, /never for code, config, or other non-writing files; use native tools/)
  assert.match(tool.description, /Discuss or compare without editing/)
  assert.match(tool.description, /create\(path,text\).*never overwrites/s)
  assert.match(tool.description, /When file or quote is unclear, use state for path, selection, line numbers, documentTarget; ask if still unclear/)
  assert.match(tool.description, /Reading is not edit permission/)
  assert.match(tool.description, /documentTarget as the replace target/)
  assert.match(tool.description, /reveal\(query\+occurrence, paragraph 1-based\/-1=last, or target\) only locates, never edits/)
  assert.match(tool.description, /replace\(target,text\).*mode before\|after\|replace/s)
  assert.match(tool.description, /replace\(query,occurrence,text\)/)
  assert.match(tool.description, /Native write only creates files or handles explicit user whole-file overwrite\/rewrite requests/)
  assert.match(tool.description, /never local edits or current-draft rewrites/)
  assert.match(tool.description, /returned file_path/)
  assert.match(tool.description, /local edits: read the file or nearby text via returned file_path/)
  assert.match(tool.description, /then native edit with minimal unique context for only that spot/)
  assert.match(tool.description, /longText/)
  assert.match(tool.description, /Without native tools, use longText to read as needed and replace to revise/)
  assert.match(tool.description, /apply_patch/)
  assert.match(tool.description, /stop and report/)
  assert.match(tool.description, /only reopen with open/)
  assert.match(tool.description, /never repeat the write/)
  assert.match(tool.parameters.target.description, /editor-returned target ID, or query for literal text; not both/)
  assert.match(tool.parameters.query.description, /Exact literal text; if repeated, use occurrence \(1-based\) to choose which match/)
  assert.equal(tool.output.schema.type, 'string')
  assert.deepEqual(tool.output.render(null, '结果'), [{type: 'text', text: '结果'}])
  assert.equal(typeof tool.execute, 'function')

  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, 'dsh-writing-guidance')
  assert.equal(sections[0].order, 620)
  assert.equal(sections[0].complete, undefined)
  assert.match(sections[0].text, /^Writing collaboration:/)
  assert.match(sections[0].text, /Discuss or compare without editing/)
  assert.match(sections[0].text, /rewrite the current draft with replace targeting documentTarget from state/)
  assert.match(sections[0].text, /Avoid generic code or shell to read or write the manuscript/)

  assert.equal(contexts.length, 1)
  const view = contexts[0]
  assert.equal(view.name, 'dsh-writing-view')
  assert.equal(view.order, 520)
  assert.equal(view.interpolate, false)
  assert.equal(view.text({session: {id: 's'}}), '')
})

test('static model-visible prompts contain no Chinese', async () => {
  const {tools, sections, contexts, routes} = load()
  const view = contexts[0]
  await post(routes[0], {sessionId: 's', action: 'poll', owner: 'main', current: '初稿.md', visible: true, epoch: 1, dirty: false, conflict: false})
  const snapshot = view.text({session: {id: 's'}})
  const prefix = snapshot.slice(0, snapshot.indexOf('{'))
  const prompts = {
    description: tools[0].description,
    guidance: sections[0].text,
    target: tools[0].parameters.target.description,
    query: tools[0].parameters.query.description,
    viewPrefix: prefix,
  }
  for (const [name, text] of Object.entries(prompts)) {
    assert.equal(typeof text, 'string', name)
    assert.ok(text.length > 0, name)
    assert.doesNotMatch(text, /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/, name)
  }
  assert.match(prefix, /^Recent visible writing snapshot/)
  assert.match(prefix, /data only/)
  assert.match(prefix, /spans use character offsets/)
  assert.match(prefix, /unclear target: verify with state/)
})

test('路由 /ka-writing 需要鉴权、只接受带自定义头的同源或桌面转发 POST', async t => {
  const {routes} = load()
  assert.equal(routes.length, 1)
  const route = routes[0]
  assert.equal(route.path, '/ka-writing')
  assert.equal(route.auth, 'required')
  const server = createServer((req, res) => Promise.resolve(route.handler(req, res)).catch(() => res.writeHead(500).end()))
  t.after(async () => {server.closeAllConnections(); await new Promise(resolve => server.close(resolve))})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const request = (headers = {}, method = 'POST') => fetch(origin + '/ka-writing', {
    method,
    headers: {'Content-Type': 'application/json', 'x-ka-writing': '1', ...headers},
    ...(method === 'POST' ? {body: JSON.stringify({sessionId: 'synthetic', action: 'poll'})} : {}),
  })

  let response = await request()
  assert.equal(response.status, 200, '桌面转发、无 Origin/Fetch-Site 的 POST')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), {})
  response = await request({origin, 'sec-fetch-site': 'same-origin'})
  assert.equal(response.status, 200)
  await response.json()

  for (const headers of [
    {origin: 'https://foreign.invalid'},
    {origin: 'null'},
    {origin: 'http://127.0.0.1:1'},
    {'sec-fetch-site': 'cross-site'},
    {'sec-fetch-site': 'same-site'},
    {'x-ka-writing': ''},
    {'x-ka-writing': '0'},
  ]) {
    response = await request(headers)
    assert.equal(response.status, 403, JSON.stringify(headers))
    assert.equal(response.headers.get('cache-control'), 'no-store')
  }
  response = await request({}, 'GET')
  assert.equal(response.status, 403)
  response = await request({}, 'PUT')
  assert.equal(response.status, 403)
})

test('轮询可重试直到领取，领取后不重放；并发写入被拒绝，结果只交给对应调用', async () => {
  const {tools, routes} = load()
  const tool = tools[0]
  const route = routes[0]
  const send = (action, id, extra = {}) => post(route, {sessionId: 's', action, id, ...extra}).then(result => result.body)
  for (const session of [{id: 's'}, {id: 's'}]) {
    const pending = tool.execute({action: 'state'}, {agent: {session}})
    assert.equal(typeof pending.then, 'function')
    const busy = await tool.execute({action: 'state'}, {agent: {session}})
    assert.equal(JSON.parse(busy).success, false)
    assert.match(JSON.parse(busy).error, /编辑器忙|无会话/)
    const {id, args} = await send('poll', undefined, {owner: 'main'})
    assert.ok(id)
    assert.deepEqual(args, {action: 'state'})
    assert.equal((await send('poll', undefined, {owner: 'main'})).id, id)
    assert.equal((await send('claim', id, {owner: 'other'})).claimed, undefined)
    assert.equal((await send('claim', id, {owner: 'main'})).claimed, true)
    assert.equal((await send('claim', id, {owner: 'main'})).claimed, false)
    assert.deepEqual(await send('poll', undefined, {owner: 'main'}), {})
    let settled = false
    pending.then(() => {settled = true})
    assert.deepEqual(await send('ack', id, {owner: 'other', result: {success: true, value: 'wrong owner'}}), {})
    assert.deepEqual(await send('ack', 'wrong-id', {owner: 'main', result: {success: true, value: 'wrong id'}}), {})
    assert.equal((await send('poll', undefined, {owner: 'other'})).id, undefined)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(settled, false, '其他窗口或错误任务 ID 的 ack 不得结束调用')
    await send('ack', id, {owner: 'main', result: {success: true, value: 1}})
    assert.deepEqual(JSON.parse(await pending), {success: true, value: 1})
  }
  const noSession = await tool.execute({action: 'state'}, {})
  assert.equal(JSON.parse(noSession).success, false)
  assert.match(JSON.parse(noSession).error, /无会话/)
})

test('系统上下文只在单一、可见且几分钟内上报的窗格给出快照，隐藏或多窗格时为空', async () => {
  const {contexts, routes} = load()
  const view = contexts[0]
  const route = routes[0]
  const poll = (current, extra = {}) => post(route, {
    sessionId: 's', action: 'poll', owner: 'main', current, visible: true, epoch: 1, ...extra,
  })
  const hint = (id = 's') => view.text({session: {id}})
  const snapshot = () => JSON.parse(hint().slice(hint().indexOf('{')))

  await poll('初稿.md', {selection: [1, 3], dirty: true, conflict: true, text: '正文'})
  assert.deepEqual(snapshot(), {path: '初稿.md', dirty: true, conflict: true, selection: [1, 3]})
  assert.equal(hint('other'), '')
  await poll('新稿.md', {dirty: false, conflict: false})
  assert.deepEqual(snapshot(), {path: '新稿.md', dirty: false, conflict: false})
  assert.doesNotMatch(hint(), /初稿|selection|正文/)

  await poll('初稿.md', {owner: 'second'})
  assert.equal(hint(), '', '两个可见窗格时不给快照')
  await poll('初稿.md', {owner: 'second', visible: false})
  assert.match(hint(), /新稿/)
  await poll(null)
  assert.equal(hint(), '')
  for (const selection of [[1, 'x'], [-1, 3], [3, 1], [0, 1.5]]) {
    await poll('初稿.md', {selection, dirty: false, conflict: false})
    assert.equal(snapshot().selection, undefined, '非法选区不透传: ' + JSON.stringify(selection))
  }
  await poll('初稿.md', {selection: [0, 5], dirty: false, conflict: false})
  assert.deepEqual(snapshot().selection, [0, 5])
})

test('系统上下文忽略超过 5 秒未上报的窗格，定时上报后恢复', async () => {
  const {contexts, routes} = load()
  const view = contexts[0], route = routes[0]
  const poll = (extra = {}) => post(route, {sessionId: 's', action: 'poll', owner: 'main', current: '夜.md', visible: true, epoch: 1, dirty: false, conflict: false, ...extra})
  const hint = () => view.text({session: {id: 's'}})
  const realNow = Date.now
  let now = 1_000_000
  Date.now = () => now
  try {
    await poll({selection: [0, 2]})
    assert.equal(JSON.parse(hint().slice(hint().indexOf('{'))).path, '夜.md')
    now += 5001
    assert.equal(hint(), '', '超时窗格不再作为系统上下文')
    await poll({visible: false})
    assert.equal(hint(), '')
    await poll({selection: [0, 2]})
    assert.deepEqual(JSON.parse(hint().slice(hint().indexOf('{'))).selection, [0, 2])
  } finally {
    Date.now = realNow
  }
})

test('编辑器失败只在当轮阻止代码类兜底工具，另一会话和下一轮恢复', async () => {
  const {hooks} = load()
  const session = {id: 'a'}
  const event = (type, data) => hooks.get('session/event')[0](session, {type, data})
  const check = async (name, target = session) => (await hooks.get('tools/pre-execute')[0]({name, agent: {session: target}}, async () => ({kind: 'allow'}))).kind
  for (const text of ['Error: unknown tool "writing_editor"', '编辑器未确认', '{"success":false}']) {
    event('tool/call', {name: 'writing_editor', callId: '1'})
    event('tool/result', {message: {toolCallId: '1', content: [{text}]}})
    for (const name of ['cua_run_code', 'run_code', 'write', 'edit', 'apply_patch', 'bash', 'mcp__x__call_tool'])
      assert.equal(await check(name), 'deny', name)
    assert.equal(await check('writing_editor'), 'allow')
    assert.equal(await check('read'), 'allow')
    assert.equal(await check('cua_run_code', {id: 'b'}), 'allow')
    event('turn/end', {})
    assert.equal(await check('cua_run_code'), 'allow')
  }
  event('tool/call', {name: 'writing_editor', callId: 'error'})
  event('tool/result', {message: {toolCallId: 'error', isError: true, content: [{text: '{"success":true}'}]}})
  assert.equal(await check('cua_run_code'), 'deny', '宿主标记 isError 时即使文本看似成功也视为失败')
  event('turn/end', {})
  assert.equal(await check('cua_run_code'), 'allow')
  event('tool/call', {name: 'writing_editor', callId: 'ok'})
  event('tool/result', {message: {toolCallId: 'ok', content: [{text: '{"success":true}'}]}})
  assert.equal(await check('cua_run_code'), 'allow')
  event('tool/result', {message: {toolCallId: 'unrelated', content: [{text: '{"success":false}'}]}})
  assert.equal(await check('cua_run_code'), 'allow')
  event('tool/call', {name: 'writing_editor', callId: 'late'})
  event('tool/result', {message: {toolCallId: 'late', content: [{text: '{"success":false}'}]}})
  assert.equal(await check('cua_run_code'), 'deny')
  event('turn/start', {})
  assert.equal(await check('cua_run_code'), 'allow')
})

test('写入调用排队期间禁止代码兜底，写入动作直接失败；新轮清除失败状态', async () => {
  const {tools, hooks} = load()
  const tool = tools[0]
  const session = {id: 'a'}
  const pre = hooks.get('tools/pre-execute')[0]
  const check = async (name, target = session) => (await pre({name, agent: {session: target}}, async () => ({kind: 'allow'}))).kind
  const pending = tool.execute({action: 'replace', query: '甲', text: '乙'}, {agent: {session}})
  assert.equal(await check('cua_run_code'), 'deny')
  assert.equal(await check('cua_run_code', {id: 'b'}), 'allow')
  assert.equal(JSON.parse(await tool.execute({action: 'state'}, {agent: {session}})).success, false)
  for (const handler of hooks.get('dispose') ?? []) handler()
  assert.equal(await pending, '插件已关闭')
  assert.equal(await check('cua_run_code'), 'allow')

  const event = (type, data) => hooks.get('session/event')[0](session, {type, data})
  event('tool/call', {name: 'writing_editor', callId: '1'})
  event('tool/result', {message: {toolCallId: '1', content: [{text: '{"success":false,"error":"失败"}'}]}})
  assert.equal(await tool.execute({action: 'replace', query: '甲', text: '乙'}, {agent: {session}}), '上次操作失败，请停止并报告')
  assert.equal(await tool.execute({action: 'create', path: 'x.md', text: '正文'}, {agent: {session}}), '上次操作失败，请停止并报告')
  assert.equal(await tool.execute({action: 'undo'}, {agent: {session}}), '上次操作失败，请停止并报告')
  event('turn/start', {})
  const retry = tool.execute({action: 'create', path: 'x.md', text: '正文'}, {agent: {session}})
  for (const handler of hooks.get('dispose') ?? []) handler()
  assert.equal(await retry, '插件已关闭')
})

test('poll/ack 的失败结果也会把当前轮标记为不可继续写入', async () => {
  const {tools, routes, hooks} = load()
  const tool = tools[0]
  const session = {id: 's'}
  const pending = tool.execute({action: 'state'}, {agent: {session}})
  const {id} = (await post(routes[0], {sessionId: 's', action: 'poll', owner: 'main'})).body
  await post(routes[0], {sessionId: 's', action: 'claim', id, owner: 'main'})
  await post(routes[0], {sessionId: 's', action: 'ack', id, owner: 'main', result: {success: false, error: '目标过期'}})
  assert.equal(JSON.parse(await pending).success, false)
  hooks.get('session/event')[0](session, {type: 'tool/call', data: {name: 'writing_editor', callId: 'c1'}})
  hooks.get('session/event')[0](session, {type: 'tool/result', data: {message: {toolCallId: 'c1', isError: false, content: [{text: '{"success":false,"error":"目标过期"}'}]}}})
  assert.equal(await tool.execute({action: 'redo'}, {agent: {session}}), '上次操作失败，请停止并报告')
  for (const handler of hooks.get('dispose') ?? []) handler()
})

test('路由对非法 JSON、未知动作给出错误 JSON，超大请求体返回 413', async () => {
  const {routes} = load()
  const route = routes[0]
  let result = await post(route, '{bad json')
  assert.equal(result.status, 200)
  assert.match(result.body.error, /操作失败/)
  result = await post(route, {sessionId: 's', action: 'unknown'})
  assert.equal(result.status, 200)
  assert.match(result.body.error, /操作失败/)
  result = await post(route, {sessionId: 's', action: 'list'})
  assert.equal(result.status, 200)
  assert.match(result.body.error, /操作失败/)
  result = await post(route, 'x'.repeat(6_500_001))
  assert.equal(result.status, 413)
  assert.equal(result.body, undefined)
})

test('last 只返回最近一次成功且已完成的 writing_editor 调用路径；失败、未完成与其他工具不算', async () => {
  const call = (callId, path) => ({type: 'tool/call', data: {name: 'writing_editor', callId, arguments: {action: 'create', path}}})
  const result = (callId, ok, isError = false) => ({type: 'tool/result', data: {message: {
    toolCallId: callId, isError, content: [{text: ok ? '{"success":true}' : '{"success":false}'}],
  }}})
  const run = async events => {
    const session = {id: 's', seq: events.length, readEvents: async () => events}
    const {routes} = load({sessions: {get: id => id === 's' ? session : undefined}})
    return (await post(routes[0], {sessionId: 's', action: 'last'})).body
  }
  assert.deepEqual(await run([
    call('c1', '雨巷.md'), result('c1', true),
    call('c2', '失败.md'), result('c2', false),
    call('c3', '报错.md'), result('c3', true, true),
    call('c4', '未完成.md'),
  ]), {path: '雨巷.md'})
  assert.deepEqual(await run([call('c1', '失败.md'), result('c1', false)]), {})
  assert.deepEqual(await run([call('c1', '未完成.md')]), {})
  assert.deepEqual(await run([
    call('c1', '雨巷.md'), result('c1', true),
    call('c2', '夜景.md'), result('c2', true),
  ]), {path: '夜景.md'})
  assert.deepEqual(await run([
    {type: 'tool/call', data: {name: 'read', callId: 'r', arguments: {file_path: '笔记.md'}}},
    result('r', true),
  ]), {})

  const stored = [
    {type: 'tool/call', data: {name: 'writing_editor', callId: 'p1', arguments: '{"action":"create","path":"旧会话.md"}'}},
    result('p1', true),
  ]
  let closed = 0
  const {routes} = load({
    sessions: {get: () => undefined},
    workspaceFiles: {scopeOf: async () => ({workspaceRoot: '/work'})},
    get: name => name === 'sessionPersistence' ? {
      open: async () => ({read: async () => ({events: stored}), close: async () => {closed++}}),
    } : undefined,
  })
  assert.deepEqual((await post(routes[0], {sessionId: 'old', action: 'last'})).body, {path: '旧会话.md'})
  assert.equal(closed, 1)

  let opened = 0
  const denied = load({
    sessions: {get: () => undefined},
    workspaceFiles: {scopeOf: async () => undefined},
    get: name => name === 'sessionPersistence' ? {
      open: async () => {opened++; return {read: async () => ({events: stored}), close: async () => {}}},
    } : undefined,
  })
  assert.deepEqual((await post(denied.routes[0], {sessionId: 'denied', action: 'last'})).body, {})
  assert.equal(opened, 0, '无当前会话工作区权限时不得打开持久会话记录')
})

test('原生文件工具经 index 接管活动稿：绑定起止身份、核对编辑意图版本并原样返回结果', async () => {
  const session = {id: 's'}
  const {tools, routes, hooks} = load({
    workspaceFiles: {scopeOf: async () => ({workspaceRoot: '/w'})},
    fs: {
      resolve: async path => ({targetKey: path}),
      processPath: path => path,
      stat: async () => ({version: 'before'}),
    },
  })
  const tool = tools[0]
  assert.ok(!tool.parameters.action.enum.includes('read') && !tool.parameters.action.enum.includes('find'))
  assert.match(tool.description, /returned file_path/)
  const route = routes[0]
  const send = (action, id, extra = {}) => post(route, {
    sessionId: 's', action, id, owner: 'main', current: '稿.md', epoch: 4, result: {success: true, version: 'before'}, ...extra,
  }).then(result => result.body)

  const exec = {agent: {session}, name: 'edit', arguments: {file_path: '稿.md'}, token: Symbol('exec')}
  await send('poll')
  const pending = hooks.get('tools/execute')[0](exec, async () => {
    assert.deepEqual(await hooks.get('fs/edit-intent')[0]({targetKey: '稿.md'}, exec, async () => undefined), {version: 'before'})
    assert.equal(await hooks.get('fs/edit-intent')[0]({targetKey: 'other'}, exec, async () => 'prior'), 'prior')
    hooks.get('fs/observed')[0]({targetKey: '稿.md'}, {kind: 'present', version: 'after'}, exec)
    return {isError: false, value: 123}
  })
  for (const action of ['nativeBegin', 'nativeEnd']) {
    await new Promise(resolve => setImmediate(resolve))
    const {id, args} = await send('poll')
    assert.equal(args.action, action)
    if (action === 'nativeEnd') assert.equal(args.version, 'after')
    assert.ok(!(await send('claim', id, {owner: 'wrong'})).claimed)
    assert.ok((await send('claim', id, {owner: 'main'})).claimed)
    await send('ack', id, {owner: 'main'})
  }
  assert.equal((await pending).value, 123)
})

test('原生文件工具失败经 index 标记当轮失败并阻止代码兜底，下一轮恢复', async () => {
  const session = {id: 's'}
  const {tools, routes, hooks} = load({
    workspaceFiles: {scopeOf: async () => ({workspaceRoot: '/w'})},
    fs: {
      resolve: async path => ({targetKey: path}),
      processPath: path => path,
      stat: async () => ({version: 'v1'}),
    },
  })
  const tool = tools[0], route = routes[0], pre = hooks.get('tools/pre-execute')[0]
  const check = async (name, target = session) =>
    (await pre({name, agent: {session: target}}, async () => ({kind: 'allow'}))).kind
  const send = (action, id, extra = {}) => post(route, {
    sessionId: 's', action, id, owner: 'main', current: '稿.md', epoch: 1, visible: true, ...extra,
  }).then(result => result.body)
  const nextJob = async action => {
    await new Promise(resolve => setImmediate(resolve))
    const {id, args} = await send('poll')
    assert.equal(args.action, action)
    assert.equal((await send('claim', id)).claimed, true)
    return id
  }
  await send('poll')
  const exec = {agent: {session}, name: 'edit', arguments: {file_path: '稿.md'}, token: Symbol('native-fail')}
  const pending = hooks.get('tools/execute')[0](exec, async () => ({isError: true, value: 'old_string not found'}))
  const beginId = await nextJob('nativeBegin')
  await send('ack', beginId, {result: {success: true, version: 'v1'}})
  const endId = await nextJob('nativeEnd')
  await send('ack', endId, {result: {success: true}})
  assert.equal((await pending).value, 'old_string not found')
  assert.equal(await check('cua_run_code'), 'deny')
  assert.equal(await check('cua_run_code', {id: 'other'}), 'allow')
  assert.equal(await tool.execute({action: 'replace', query: '甲', text: '乙'}, {agent: {session}}), '上次操作失败，请停止并报告')
  hooks.get('session/event')[0](session, {type: 'turn/start', data: {}})
  assert.equal(await check('cua_run_code'), 'allow')
  for (const handler of hooks.get('dispose') ?? []) handler()
})
