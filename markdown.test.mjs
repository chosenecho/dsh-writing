// L1 单元测试：Markdown 排版、可见文字复制/引用与按原稿位置替换（W02、W05）。
// 排版模块只做离线解析，不加载远程资源、不执行 HTML。
import test from 'node:test'
import assert from 'node:assert/strict'
import {layout, visibleText, replacement} from './markdown/layout.mjs'

const visible = text => visibleText(text, 0, text.length, layout(text))
const styles = (text, kind) => layout(text)[kind].map(item => item.style)
function edit(text, from, to, value) {
  const r = replacement(text, layout(text), from, to, value)
  return text.slice(0, r.start) + r.value + text.slice(r.end)
}

test('标题、粗体、斜体、删除线与行内代码在原文位置排版', () => {
  const text = '# 标题一\n\n## 二级\n\n**粗体** *斜体* ~~删除~~ `代码`'
  const parsed = layout(text)
  assert.equal(visible(text), '标题一\n\n二级\n\n粗体 斜体 删除 代码')
  assert.deepEqual(parsed.marks.map(mark => [text.slice(mark.from, mark.to), mark.style]), [
    ['粗体', 'strong'], ['斜体', 'em'], ['删除', 'strike'], ['代码', 'inline'],
  ])
  assert.deepEqual(parsed.lines.map(line => [line.pos, line.style]), [[0, 'h1'], [7, 'h2']])
  assert.ok(parsed.hidden.some(range => range.from === 0 && range.to === 2))
})

test('引用、无序/有序列表、任务列表与分隔线按可见样式简排', () => {
  const text = '> 引用一行\n> 第二行\n\n- 项目一\n- 项目二\n1. 有序\n- [ ] 待办\n- [x] 完成\n\n---'
  const parsed = layout(text)
  assert.equal(visible(text), '引用一行\n第二行\n\n• 项目一\n• 项目二\n1. 有序\n• ☐ 待办\n• ☑ 完成\n\n───────')
  assert.deepEqual(parsed.lines.map(line => line.style), ['quote', 'quote', 'list', 'list', 'list', 'list', 'list'])
})

test('围栏代码与缩进代码保持原文位置，语言名单独标记', () => {
  const text = '```js\nconst a = 1\n```\n\n    缩进代码'
  const parsed = layout(text)
  assert.equal(visible(text), 'js\nconst a = 1\n\n\n    缩进代码')
  assert.deepEqual(parsed.marks, [{from: 3, to: 5, style: 'language'}])
  assert.deepEqual(parsed.lines.map(line => line.style), ['code', 'code', 'code', 'code'])
  assert.ok(parsed.hidden.some(range => range.from === 0 && range.to === 3))
})

test('表格用分隔线简排，链接显示文字，图片显示替代文字，HTML 保持字面', () => {
  const table = '| 姓名 | 年龄 |\n| --- | --- |\n| 甲 | 1 |'
  assert.equal(visible(table), '│ 姓名 │ 年龄 │\n\n│ 甲 │ 1 │')
  assert.deepEqual(styles(table, 'lines'), ['head', 'cell'])

  const rich = '去[老街](https://example.org/a "标题")走走，看 ![月亮](moon.png) 和 <b>HTML</b>'
  assert.equal(visible(rich), '去老街走走，看 月亮 和 <b>HTML</b>')
  assert.deepEqual(layout(rich).marks.map(mark => [rich.slice(mark.from, mark.to), mark.style]), [
    ['老街', 'link'], ['月亮', 'link'],
  ])
  assert.ok(layout(rich).hidden.some(range => rich.slice(range.from, range.to).includes('https://example.org/a')))

  assert.equal(visible('转义 \\* 不是斜体，<em>x</em> 保持字面'), '转义 * 不是斜体，<em>x</em> 保持字面')
  assert.equal(visible('**未闭合的粗体'), '**未闭合的粗体')
})

test('嵌套样式、列表内的格式化文字和链接里的图片都只显示可见文字', () => {
  assert.equal(visible('[**父亲**的手机](https://example.org)'), '父亲的手机')
  assert.equal(visible('- **粗体项目**\n  - 嵌套 *斜体*\n    - [链接](u)'), '• 粗体项目\n  • 嵌套 斜体\n    • 链接')
  assert.equal(visible('| **列一** | [二](u) |\n| :--- | ---: |\n| `a` | b |'), '│ 列一 │ 二 │\n\n│ a │ b │')
  assert.equal(visible('[![图片替代](img.png)](https://example.org)'), '图片替代')
  assert.equal(visible('***同时粗斜*** 和 ___下划线斜___'), '同时粗斜 和 下划线斜')
})

test('排版选区只复制可见正文并保留换行', () => {
  const text = '# 标题\n\n> **父亲**的[手机](https://example.org)\n\n- 录音'
  assert.equal(visibleText(text, 0, text.length, layout(text)), '标题\n\n父亲的手机\n\n• 录音')
  const start = text.indexOf('父亲'), end = text.indexOf('手机') + 2
  assert.equal(visibleText(text, start, end, layout(text)), '父亲的手机')
  // 源码模式没有排版解析，同一段原样携带 Markdown 标记。
  assert.equal(visibleText(text, start - 2, end, {hidden: [], marks: [], lines: [], pairs: []}), '**父亲**的[手机')
})

test('同一句出现两次，按原稿位置修改第二处并保留加粗', () => {
  const text = '🙂**手机**和**手机**'
  const i = text.lastIndexOf('手机')
  for (const from of [i - 2, i]) for (const to of [i + 2, i + 4])
    assert.equal(edit(text, from, to, '电话'), '🙂**手机**和**电话**')
  assert.equal(edit(text, i, i + 2, ''), '🙂**手机**和')
})

test('跨段改写和删除都能闭合两端格式，不留下孤立标记', () => {
  const text = '**智能手机**。\n\n父亲的**智能手机**'
  const start = text.indexOf('手机'), end = text.lastIndexOf('手机')
  assert.equal(edit(text, start, end, '和'), '**智能**和**手机**')
  assert.equal(edit(text, start, end, ''), '**智能手机**')
  assert.equal(visibleText(text, start, end, layout(text)), '手机。\n\n父亲的智能')
})

test('编辑链接文字保留地址，跨链接边界时保留未改部分', () => {
  const text = '去[老街](street)走走'
  assert.equal(edit(text, 2, 4, '小巷'), '去[小巷](street)走走')
  assert.equal(edit(text, 3, text.length, '家'), '去[老](street)家')
})

test('整篇删除格式文字后可见正文仍与替换结果一致', () => {
  const text = '**粗体**和[链接](u)'
  assert.equal(edit(text, 0, text.length, ''), '')
  assert.equal(edit(text, text.indexOf('链接'), text.indexOf('链接') + 2, '文字'), '**粗体**和[文字](u)')
  assert.equal(visible(edit(text, text.indexOf('链接'), text.indexOf('链接') + 2, '文字')), '粗体和文字')
})
