// L1 界面行为：用最小 React 假实现渲染 client.js 注册的真实面板组件，
// 核对可访问名称、禁用状态、底部状态以及窄栏隐藏标签的样式输出。
// 实际主题、浮层位置与窄栏视觉仍以隔离宿主里的界面验收为准。
import test from 'node:test'
import assert from 'node:assert/strict'
import {createWorkspace} from './tests/helpers/client-harness.mjs'

function mount(sessionId = 's1') {
  const workspace = createWorkspace()
  const m = workspace.createEditor(sessionId)
  const slots = new Map(), tabs = [], closeHandlers = [], opened = []
  const ctx = {
    effect(setup) { setup() },
    on() {},
    slots: {
      inject(_name, setup) { return setup() },
      register(meta, component) { slots.set(meta.name, component); return () => {} },
    },
    sidebarRightTabs: {register(def) { tabs.push(def); return () => {}}},
    sidebarRight: {
      registerCloseHandler(kind, handler) { closeHandlers.push({kind, handler}); return () => {}},
      openTabIn(sid, kind) { opened.push({sid, kind}) },
      tabsIn() { return [] },
      closeIn() { return Promise.resolve() },
    },
  }
  m.plugin.apply(ctx)
  const Body = slots.get('sidebar.right.pane.tab')
  assert.equal(typeof Body, 'function')
  const inputActions = {insertQuote() { return true }}
  return {m, workspace, slots, tabs, closeHandlers, opened, render: () => expand(Body({sessionId, inputActions}))}
}

function expand(node) {
  if (Array.isArray(node)) return node.flatMap(expand)
  if (node == null || typeof node === 'boolean') return []
  if (typeof node !== 'object') return [String(node)]
  if (typeof node.type === 'function') return expand(node.type(node.props))
  return [{tag: node.type, props: node.props, children: expand(node.props.children ?? [])}]
}

function elements(nodes, predicate, found = []) {
  for (const node of nodes) {
    if (typeof node === 'string') continue
    if (predicate(node)) found.push(node)
    elements(node.children, predicate, found)
  }
  return found
}

const byTag = (nodes, tag) => elements(nodes, node => node.tag === tag)
const button = (nodes, label) => elements(nodes, node => node.tag === 'button' && node.props['aria-label'] === label)[0]
const text = nodes => nodes.map(node => typeof node === 'string' ? node : text(node.children)).join('')
const styles = nodes => byTag(nodes, 'style').map(node => text(node.children)).join('\n')

test('Markdown 与纯文本都渲染引用浮钮，沿用宿主浮层样式并在忙碌或组词时禁用', async () => {
  const {m, render} = mount()
  await m.run({action: 'create', path: '摘录.md', text: '**粗体**和[链接](https://example.org)'})
  m.select(0, 6)
  for (const source of [false, true]) {
    m.set({source})
    for (const lock of [{}, {busy: true}, {composing: true}]) {
      m.set({busy: false, composing: false, ...lock})
      const tree = render()
      const quote = button(tree, '引用文本')
      assert.ok(quote, '应渲染带可访问名称的引用按钮')
      assert.equal(quote.props.className, 'ka-writing-quote-action')
      assert.equal(quote.props.disabled, Boolean(lock.busy || lock.composing))
      const shell = elements(tree, node => String(node.props.className ?? '').split(/\s+/).includes('ka-writing-quote'))[0]
      assert.ok(shell, '浮钮容器应带宿主风格的引用浮层类名')
      const css = styles(tree)
      assert.match(css, /\.ka-writing-quote\{[^}]*--dsw-alias-button-floating-fill[^}]*--dsw-elevation-panel/)
      assert.match(css, /\.ka-writing-quote button\{[^}]*--dsw-alias-label-primary[^}]*--dsw-font-xs-13/)
      // 窗格级按钮默认样式必须排除引用浮钮，否则会覆盖浮钮的字体、圆角、悬浮填充与焦点环。
      for (const rule of [
        /\.kw-pane button:not\(\.dd-swatch\):not\(\.ka-writing-quote-action\)\{/,
        /\.kw-pane button:not\(\.dd-swatch\):not\(\.ka-writing-quote-action\):enabled:hover\{/,
        /\.kw-pane button:not\(\.ka-writing-quote-action\):disabled\{/,
        /\.kw-pane :is\(button,input\):not\(\.ka-writing-quote-action\):focus-visible\{/,
      ]) assert.match(css, rule, '窗格通用按钮规则不得覆盖引用浮钮: ' + rule)
      assert.match(css, /\.ka-writing-quote button:focus-visible\{background:var\(--dsw-alias-button-floating-hover\)\}/)
      assert.match(css, /\.ka-writing-quote button:hover:not\(:disabled\)\{background:var\(--dsw-alias-button-floating-hover\)\}/)
    }
  }
  m.set({busy: false, composing: false})

  await m.run({action: 'create', path: '摘录.txt', text: '纯文本正文'})
  m.select(0, 2)
  for (const lock of [{}, {busy: true}, {composing: true}]) {
    m.set({busy: false, composing: false, ...lock})
    const tree = render()
    const quote = button(tree, '引用文本')
    assert.ok(quote, '纯文本输入框应渲染同一个引用按钮')
    assert.equal(quote.props.className, 'ka-writing-quote-action')
    assert.equal(quote.props.disabled, Boolean(lock.busy || lock.composing))
    assert.equal(byTag(tree, 'textarea').length, 1)
  }
  m.set({busy: false, composing: false})
})

test('工具栏按状态启停并保留名称与提示，窄栏只隐藏文字标签，底部显示状态和字数', async () => {
  const {m, render} = mount()
  await m.run({action: 'create', path: '草稿.md', text: '甲 乙\n丙'})
  let tree = render()
  const toolbar = elements(tree, node => node.props.role === 'toolbar')[0]
  assert.ok(toolbar)
  assert.equal(toolbar.props['aria-label'], '文稿操作')
  for (const [label, hint] of [
    ['撤销 AI 修改', '撤销 AI 修改'],
    ['重做 AI 修改', '重做 AI 修改'],
    ['保存', '保存 (Ctrl / ⌘ + S)'],
    ['另存副本', '另存并打开副本'],
  ]) {
    const item = button(tree, label)
    assert.ok(item, '缺少工具栏按钮: ' + label)
    assert.equal(item.props.title, hint)
    assert.ok(elements([item], node => node.tag === 'span' && node.props.className === 'ka-writing-label').length === 1)
  }
  const disabled = (nodes, label) => Boolean(button(nodes, label).props.disabled)
  assert.equal(disabled(tree, '撤销 AI 修改'), true)
  assert.equal(disabled(tree, '重做 AI 修改'), true)
  assert.equal(disabled(tree, '保存'), true)
  assert.equal(disabled(tree, '另存副本'), false)

  await m.run({action: 'replace', query: '甲', text: '新'})
  tree = render()
  assert.equal(disabled(tree, '撤销 AI 修改'), false)
  assert.equal(disabled(tree, '保存'), true, '刚保存完成时保存按钮不可用')
  m.set({dirty: true})
  assert.equal(disabled(render(), '保存'), false)
  m.set({dirty: false, busy: true})
  assert.equal(disabled(render(), '另存副本'), true, '载入或文件操作期间禁用另存副本')
  m.set({busy: false})

  tree = render()
  const css = styles(tree)
  assert.match(css, /\.ka-writing-label\{white-space:nowrap\}/)
  assert.match(css, /@container writingbar \(max-width: 480px\)\{\.ka-writing-label\{display:none\}\}/)
  assert.ok(byTag(tree, 'footer').length === 1)
  assert.match(text(byTag(tree, 'footer')), /已保存/)
  assert.match(text(byTag(tree, 'footer')), /3 字/)

  const selected = {key: 'draft-key', text: '暂存正文', updatedAt: 1}
  m.set({stashUnavailable: true, drafts: [selected], recoveryConflict: selected})
  tree = render()
  assert.match(text(byTag(tree, 'footer')), /本地暂存不可用/)
  assert.ok(elements(tree, node => node.tag === 'select' && node.props['aria-label'] === '选择暂存').length === 1)
  for (const label of ['另存暂存', '恢复暂存', '丢弃'])
    assert.equal(elements(tree, node => node.tag === 'button' && text(node.children) === label).length, 1, label)
})

test('插件为当前会话注册写作页签与关闭处理器，关闭时保存失败保留草稿并重新展开', async () => {
  const {m, workspace, slots, tabs, closeHandlers, opened} = mount()
  assert.equal(tabs.length, 1)
  assert.equal(tabs[0].id, 'dsh-writing')
  assert.equal(tabs[0].kind, 'writing')
  assert.equal(tabs[0].keepMounted, true)
  assert.equal(tabs[0].title(), '写作')
  assert.equal(tabs[0].guide[0].id, 'writing')
  for (const name of [
    'sidebar.right.pane.tab', 'sidebar.right.pane.tab.title', 'conversation.session.header.actions',
    'conversation.hero.options', 'sidebar.right.tab.document.actions',
  ]) assert.ok(slots.has(name), name)
  assert.equal(closeHandlers.length, 1)
  assert.equal(closeHandlers[0].kind, 'writing')

  await m.run({action: 'create', path: '草稿.md', text: '原文'})
  m.manual('新稿')
  workspace.control.failSaves = () => '磁盘写入失败'
  closeHandlers[0].handler('s1')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(m.snapshot().text, '新稿')
  assert.equal(m.snapshot().dirty, true)
  assert.equal(m.snapshot().status, '磁盘写入失败')
  assert.equal(workspace.control.disk('草稿.md'), '原文')
  assert.deepEqual(opened, [{sid: 's1', kind: 'writing'}], '保存失败应重新展开当前写作页签')
  assert.equal(workspace.sessionStorageFor('s1').get('writing-hidden:s1'), undefined)

  workspace.control.failSaves = null
  closeHandlers[0].handler('s1')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(workspace.control.disk('草稿.md'), '新稿')
  assert.equal(workspace.sessionStorageFor('s1').get('writing-hidden:s1'), '1')
  assert.deepEqual(opened, [{sid: 's1', kind: 'writing'}], '保存成功后只隐藏，不再重新展开')
})
