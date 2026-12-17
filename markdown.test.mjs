import test from 'node:test'
import assert from 'node:assert/strict'
import {layout,visibleText,replacement} from './markdown/layout.mjs'

function edit(text,from,to,value) {
  const r=replacement(text,layout(text),from,to,value)
  return text.slice(0,r.start)+r.value+text.slice(r.end)
}

test('排版选区只复制可见正文，保留换行',()=>{
  const text='# 标题\n\n> **父亲**的[手机](https://example.org)\n\n- 录音'
  assert.equal(visibleText(text,0,text.length,layout(text)),'标题\n\n父亲的手机\n\n• 录音')
})

test('同一句出现两次，按原稿位置修改第二处，保留加粗',()=>{
  const text='🙂**手机**和**手机**'
  const i=text.lastIndexOf('手机')
  for(const from of [i-2,i]) for(const to of [i+2,i+4])
    assert.equal(edit(text,from,to,'电话'),'🙂**手机**和**电话**')
  assert.equal(edit(text,i,i+2,''),'🙂**手机**和')
})

test('跨段改写和删除都能闭合两端格式',()=>{
  const text='**智能手机**。\n\n父亲的**智能手机**'
  const start=text.indexOf('手机'),end=text.lastIndexOf('手机')
  assert.equal(edit(text,start,end,'和'),'**智能**和**手机**')
  assert.equal(edit(text,start,end,''),'**智能手机**')
  assert.equal(visibleText(text,start,end,layout(text)),'手机。\n\n父亲的智能')
})

test('编辑链接文字保留地址，跨链接边界时保留未改部分',()=>{
  const text='去[老街](street)走走'
  assert.equal(edit(text,2,4,'小巷'),'去[小巷](street)走走')
  assert.equal(edit(text,3,text.length,'家'),'去[老](street)家')
})
