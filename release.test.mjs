// Run with node --test. Exercise the shipped client against synthetic files only.
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import test from 'node:test'

const source = readFileSync(new URL('./client.js',import.meta.url), 'utf8')
function workspace(text = '原文') {
  const files = new Map([['A.txt', text], ['B.txt', '另一篇']])
  const versions = new Map(), storage = new Map()
  function editor(id) {
    const sandbox = {
      crypto, AbortSignal, setTimeout, clearTimeout,
      window: {__ModuleLoader__: {load: plugin => plugin.factory(() => ({}))}},
      localStorage: {get length(){return storage.size},key:i=>[...storage.keys()][i],getItem: k => storage.get(k) ?? null,
        setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k)},
      async fetch(url, {body}) {
        const {action,path,text,version} = JSON.parse(body)
        let rev = versions.get(path) ?? 1
        if (action === 'save' && (id === 'offline' || version !== String(rev))) throw Error('save failed')
        if (action === 'create' && files.has(path)) throw Error('duplicate')
        if (action === 'save' || action === 'create') {
          files.set(path,text)
          versions.set(path,++rev)
        } else if (action !== 'read' || !files.has(path)) throw Error('unexpected request')
        return {ok:true,json:async () => ({text:files.get(path),version:String(rev),workspaceId:'/test'})}
      }
    }
    vm.runInNewContext(source.replace('const editors=new Map()',
      'const editors=new Map();globalThis.makeEditor=editor'), sandbox)
    return sandbox.makeEditor(id)
  }
  return {editor,files,storage}
}

test('另存后重开原件再切稿，原件保持不变', async () => {
  const {editor,files} = workspace(), a = editor('a')
  assert.ok(await a.open('read','A.txt'))
  a.manual('副本')
  assert.ok(await a.open('copy','copy.txt'))
  assert.equal(files.get('copy.txt'),'副本')
  assert.equal(files.get('A.txt'),'原文')
  assert.ok(await a.open('read','A.txt'))
  assert.ok(await a.open('read','B.txt'))
  assert.equal(files.get('A.txt'),'原文')
})

test('乙成功保存后甲仍有可恢复的暂存', async () => {
  const {editor,storage,files} = workspace(), a = editor('offline'), b = editor('b')
  for (const m of [a,b]) assert.ok(await m.open('read','A.txt'))
  a.manual('甲稿')
  assert.equal(await a.save(),false)
  const retained = () => [...storage.values()].some(value => value.includes('甲稿'))
  assert.ok(retained())
  b.manual('乙稿')
  assert.ok(await b.save())
  assert.equal(files.get('A.txt'),'乙稿')
  assert.ok(retained())
})

test('唯一匹配也拒绝第零处', async () => {
  const a = workspace().editor('a')
  assert.ok(await a.open('read','A.txt'))
  assert.equal((await a.run({action:'find',query:'原文',occurrence:0})).success,false)
})

test('长稿逐页返回完整 Unicode 字符', async () => {
  const text = '甲'.repeat(2999) + '🌙尾'
  const a = workspace(text).editor('a')
  assert.ok(await a.open('read','A.txt'))
  const first = await a.run({action:'read'})
  const last = await a.run({action:'read',offset:first.next})
  assert.equal(first.text + last.text,text)
  assert.ok(first.text.isWellFormed() && last.text.isWellFormed())
})
