// L1 界面契约补充：只核对源码中稳定、可观察的宿主样式与可访问名称（W02、W04）。
// 实际主题、浮层位置与窄栏呈现仍以真实宿主里的界面验收为准。
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
const count = text => source.split(text).length - 1

test('Markdown 与纯文本共用宿主风格的引用浮钮，禁用态覆盖忙碌与组词', () => {
  assert.equal(count('h(QuoteAction,'), 2, '排版编辑器与纯文本输入框各挂一次引用浮钮')
  assert.ok(source.includes("'aria-label':'引用文本'"))
  assert.ok(source.includes("className:'ka-writing-quote-action'"))
  assert.equal(count('disabled:s.busy||s.composing,'), 2)
  assert.ok(!source.includes("},'引用到对话'"), '旧文案已统一为引用文本')
  for (const token of [
    'var(--dsw-alias-button-floating-fill)',
    'var(--dsw-alias-button-floating-hover)',
    'var(--dsw-alias-label-primary)',
    'var(--dsw-font-xs-13)',
    'var(--dsw-elevation-panel)',
  ]) assert.ok(source.includes(token), token)
  // 窗格级按钮默认样式不能盖掉引用浮钮的字体、圆角、悬浮填充与焦点环。
  for (const selector of [
    '.kw-pane button:not(.dd-swatch):not(.ka-writing-quote-action){',
    '.kw-pane button:not(.dd-swatch):not(.ka-writing-quote-action):enabled:hover{',
    '.kw-pane button:not(.ka-writing-quote-action):disabled{',
    '.kw-pane :is(button,input):not(.ka-writing-quote-action):focus-visible{',
  ]) assert.ok(source.includes(selector), selector)
  assert.ok(source.includes('.ka-writing-quote button:focus-visible{background:var(--dsw-alias-button-floating-hover)}'))
  assert.ok(source.includes('.ka-writing-quote button:hover:not(:disabled){background:var(--dsw-alias-button-floating-hover)}'))
})

test('工具栏保留撤销、重做、保存、另存副本的名称与提示，窄栏只隐藏文字标签，底部显示状态和字数', () => {
  for (const label of ['撤销 AI 修改', '重做 AI 修改', '保存', '另存副本']) assert.ok(source.includes(`item('${label}'`), label)
  assert.ok(source.includes('title:hint'))
  assert.ok(source.includes("'aria-label':label"))
  assert.ok(source.includes('.ka-writing-label{white-space:nowrap}'))
  assert.ok(source.includes('@container writingbar (max-width: 480px){.ka-writing-label{display:none}}'))
  assert.ok(source.includes("s.path&&h('span',null,Array.from(s.text.replace(/\\s/g,'')).length+' 字')"))
  assert.ok(source.includes("' · 本地暂存不可用'"))
  assert.ok(source.includes("'恢复暂存'") && source.includes("'另存暂存'") && source.includes("'丢弃'"))
})
