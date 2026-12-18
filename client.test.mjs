import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

function fixture(env={}){
  const files=env.files??=new Map(), storage=env.storage??=new Map()
  const sandbox={localStorage:{get length(){return storage.size},key:i=>[...storage.keys()][i],getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},AbortSignal,crypto,setTimeout,clearTimeout,
    window:{__ModuleLoader__:{load:plugin=>plugin.factory(()=>({}))}},
    async fetch(url,options){
      const {action,path,text}=JSON.parse(options.body)
      if(action==='create' && files.has(path)) throw Error('duplicate')
      if(action==='save' && env.fail)throw Error('offline')
      if(action==='save')await env.wait
      if(action==='save'||action==='create') files.set(path,text)
      return {ok:true,json:async()=>({text:files.get(path),version:env.version||'v1',workspaceId:env.workspace||'/a'})}
    }}
  const source=readFileSync(new URL('./client.js',import.meta.url),'utf8')
  vm.runInNewContext(source.replace('const editors=new Map()', 'const editors=new Map();globalThis.model=editor("test")'),sandbox)
  return {m:sandbox.model,files}
}


test('Markdown and plain text share the host-styled quote action',()=>{
  const source=readFileSync(new URL('./client.js',import.meta.url),'utf8')
  assert.equal(source.split('h(QuoteAction,').length-1,2)
  assert.ok(source.includes("'aria-label':'引用文本'"))
  assert.ok(source.includes("className:'ka-writing-quote-action'"))
  assert.ok(source.includes('var(--dsw-alias-button-floating-fill)'))
  assert.ok(source.includes('var(--dsw-alias-button-floating-hover)'))
  assert.equal(source.split('disabled:s.busy||s.composing,').length-1,2)
  assert.ok(source.includes("item('撤销 AI 修改'"))
  assert.ok(source.includes('white-space:nowrap'))
  assert.ok(!source.includes("},'引用到对话'"))
  // Pane-wide button defaults used to override the quote button's font, radius,
  // hover fill and focus ring because their selectors were more specific.
  for(const selector of [
    '.kw-pane button:not(.dd-swatch):not(.ka-writing-quote-action){',
    '.kw-pane button:not(.dd-swatch):not(.ka-writing-quote-action):enabled:hover{',
    '.kw-pane button:not(.ka-writing-quote-action):disabled{',
    '.kw-pane :is(button,input):not(.ka-writing-quote-action):focus-visible{',
  ]) assert.ok(source.includes(selector),selector)
  assert.match(source,/\.ka-writing-quote button\{\s+color:var\(--dsw-alias-label-primary\);font:var\(--dsw-font-xs-13\);/)
  assert.ok(source.includes('.ka-writing-quote button:focus-visible{background:var(--dsw-alias-button-floating-hover)}'))
  assert.ok(source.includes('.ka-writing-quote button:hover:not(:disabled){background:var(--dsw-alias-button-floating-hover)}'))
})

const create=text=>({action:'create',path:'父亲.md',text})
test('crossing either boundary invalidates the pending local target without broadening it',async()=>{
  for(const text of ['全新手稿','新开头丙丁戊','甲乙新结尾','甲丁戊']){
    const {m,files}=fixture()
    await m.run(create('甲乙丙丁戊'))
    const {target}=await m.run({action:'reveal',query:'乙丙'})
    m.manual(text)
    await m.save()
    assert.equal((await m.run({action:'state'})).target,undefined)
    assert.equal((await m.run({action:'replace',target,text:'AI'})).success,false)
    assert.equal(files.get('父亲.md'),text)
  }
})
test('deletion undo and redo keep later edits on both sides and earlier history',async()=>{
  const {m,files}=fixture()
  await m.run(create('甲中乙尾'))
  await m.run({action:'replace',query:'尾',text:'末'})
  await m.run({action:'replace',query:'中',text:''})
  m.manual('甲乙末新结尾')
  m.manual('前甲乙末新结尾')
  for(const [action,expected] of [['undo','前甲中乙末新结尾'],['undo','前甲中乙尾新结尾'],['redo','前甲中乙末新结尾'],['redo','前甲乙末新结尾']]){
    assert.ok((await m.run({action})).success)
    assert.equal(files.get('父亲.md'),expected)
  }
  m.manual('前甲改乙末新结尾')
  assert.equal((await m.run({action:'undo'})).success,false)
})
test('manual close restores a failed save or composing draft, never a successful save',async()=>{
  const env={fail:true}, {m,files}=fixture(env)
  await m.run(create('原文'))
  let shown=0
  const reopen=()=>{shown++}
  m.manual('新稿')
  await m.close(reopen)
  assert.equal(shown,1)
  assert.equal(m.snapshot().dirty,true)
  assert.equal(m.snapshot().status,'offline')
  assert.equal(env.storage.size,1)
  env.fail=false
  m.set({composing:true})
  await m.close(reopen)
  assert.equal(shown,2)
  assert.equal(files.get('父亲.md'),'原文')
  m.bind(null)
  m.bind({visible:()=>true})
  assert.equal(m.snapshot().composing,false)
  assert.equal(m.snapshot().dirty,true)
  await m.close(reopen)
  assert.equal(shown,2)
  assert.equal(files.get('父亲.md'),'新稿')
})
test('native read saves pending text and native edit enters undo history',async()=>{
  const {m,files}=fixture()
  await m.run(create('前文\n旧定义\n后文'))
  m.manual('手改前文\n旧定义\n后文')
  assert.ok((await m.run({action:'nativeBegin',id:'n',path:'父亲.md'})).success)
  assert.equal(files.get('父亲.md'),'手改前文\n旧定义\n后文')
  files.set('父亲.md','手改前文\n新定义\n后文')
  assert.ok((await m.run({action:'nativeEnd',id:'n'})).success)
  assert.equal(m.snapshot().busy,false)
  assert.equal(m.snapshot().text,files.get('父亲.md'))
  assert.ok((await m.run({action:'undo'})).success)
  assert.equal(files.get('父亲.md'),'手改前文\n旧定义\n后文')
  assert.ok((await m.run({action:'redo'})).success)
  assert.equal(files.get('父亲.md'),'手改前文\n新定义\n后文')
})
test('native begin refuses wrong file or failed save and keeps dirty text',async()=>{
  const env={}, {m}=fixture(env)
  await m.run(create('原文'));m.manual('手稿');env.fail=true
  assert.equal((await m.run({action:'nativeBegin',id:'n',path:'父亲.md'})).success,false)
  assert.equal(m.snapshot().text,'手稿')
  assert.equal(m.snapshot().busy,false)
  assert.equal((await m.run({action:'nativeBegin',id:'n',path:'另一篇.md'})).success,false)
  env.fail=false;await m.save()
})
test('native dispatch never overwrites concurrent local input and rejects late identities',async()=>{
  const {m,files}=fixture()
  await m.run(create('原文'))
  await m.run({action:'nativeBegin',id:'n',path:'父亲.md'})
  m.manual('本地输入');files.set('父亲.md','磁盘修改')
  assert.equal((await m.run({action:'nativeEnd',id:'wrong'})).success,false)
  assert.equal(m.snapshot().busy,true)
  assert.equal((await m.run({action:'nativeEnd',id:'n'})).success,false)
  assert.equal(m.snapshot().text,'本地输入')
  assert.equal(m.snapshot().busy,false)
  // Failed reconciliation must not leave an autosave queued against old content.
  await new Promise(r=>setTimeout(r,650))
  assert.equal(files.get('父亲.md'),'磁盘修改')
})
test('native sync keeps BOM, CRLF and emoji and undo retains unrelated later edits',async()=>{
  const {m,files}=fixture()
  await m.run(create('\uFEFF甲🌙\r\n旧定义\r\n后文\r\n'))
  await m.run({action:'nativeBegin',id:'n',path:'父亲.md'})
  files.set('父亲.md','\uFEFF甲🌙\r\n新定义\r\n后文\r\n')
  assert.ok((await m.run({action:'nativeEnd',id:'n'})).success)
  m.manual('新增甲🌙\n新定义\n后文\n')
  assert.ok((await m.run({action:'undo'})).success)
  assert.equal(files.get('父亲.md'),'\uFEFF新增甲🌙\r\n旧定义\r\n后文\r\n')
})
test('close saves before hiding, preserves failed drafts and waits for IME',async()=>{
  const env={}, {m,files}=fixture(env)
  await m.run(create('原文'))
  let hidden=0
  const hide=async()=>{hidden++;m.close()}
  m.manual('手改')
  assert.ok((await m.run({action:'close'},null,m.epoch(),hide)).success)
  assert.equal(files.get('父亲.md'),'手改')
  assert.equal(hidden,1)
  env.fail=true;m.manual('保留草稿')
  assert.equal((await m.run({action:'close'},null,m.epoch(),hide)).success,false)
  assert.equal(hidden,1)
  assert.equal(m.snapshot().text,'保留草稿')
  env.fail=false;m.set({composing:true})
  const closing=m.run({action:'close'},null,m.epoch(),hide)
  await new Promise(r=>setTimeout(r,5));assert.equal(hidden,1)
  m.manual('输入法完成');m.set({composing:false})
  assert.ok((await closing).success)
  assert.equal(files.get('父亲.md'),'输入法完成')
})
test('manual file switch cancels queued operations for the old view',async()=>{
  const {m,files}=fixture()
  await m.run(create('原文'))
  const expected=m.epoch(),{documentTarget}=await m.run({action:'state'})
  await m.open('create','另一篇.md','另一篇')
  assert.equal((await m.run({action:'replace',target:documentTarget,text:'误写'},null,expected)).success,false)
  assert.equal((await m.run({action:'close'},null,expected,()=>{throw Error('must not hide')})).success,false)
  assert.equal(files.get('另一篇.md'),'另一篇')
})
test('three new drafts switch the visible text and reopening preserves all three',async()=>{
  const {m,files}=fixture(), shown=[]
  const show=()=>m.bind({visible:()=>true,reveal:s=>{shown.push([s.path,s.text]);return true}})
  const drafts=['rain','wind','snow'].map(t=>[t+'.md','# '+t])
  for(const [path,text] of drafts){
    const result=await m.run({action:'create',path,text},show)
    assert.ok(result.success && result.visible && result.saved)
    assert.equal(result.path,path)
  }
  assert.equal((await m.run({action:'create',path:'rain.md',text:'collision'},show)).success,false)
  assert.ok((await m.run({action:'open',path:'rain.md'},show)).success)
  assert.deepEqual(shown,[...drafts,drafts[0]])
  assert.deepEqual([...files],drafts)
})

test('create, locate second phrase, replace, undo, redo, reject expired target',async()=>{
  const {m,files}=fixture()
  const original='父亲。\n\n父亲。'
  assert.ok((await m.run(create(original))).success)
  assert.equal(files.get('父亲.md'),original)
  assert.equal((await m.run({action:'find',query:'父亲'})).success,false)
  const {target}=await m.run({action:'reveal',query:'父亲',occurrence:2})
  assert.equal(m.snapshot().mark.start,5)
  assert.equal((await m.run({action:'state'})).target,target)
  assert.equal((await m.run({action:'read',paragraph:-1})).text,'父亲。')
  const r=await m.run({action:'reveal',paragraph:2})
  await m.run({action:'replace',target:r.target,text:'父亲抬起头。'})
  assert.equal(m.snapshot().text,'父亲。\n\n父亲抬起头。')
  assert.equal((await m.run({action:'replace',target:r.target,text:'过期'})).success,false)
  await m.run({action:'undo'})
  assert.equal(m.snapshot().text,original)
  await m.run({action:'redo'})
  assert.equal(files.get('父亲.md'),'父亲。\n\n父亲抬起头。')
})

test('insert, delete and undo preserve unrelated hand edits',async()=>{
  const {m}=fixture()
  const {documentTarget}=await m.run(create('开头'))
  await m.run({action:'replace',mode:'after',target:documentTarget,text:'结尾'})
  assert.equal(m.snapshot().text,'开头结尾')
  m.manual('手改开头结尾')
  await m.save()
  await m.run({action:'undo'})
  assert.equal(m.snapshot().text,'手改开头')
  await m.run({action:'redo'})
  assert.equal(m.snapshot().text,'手改开头结尾')
  const {target}=await m.run({action:'find',query:'结尾'})
  await m.run({action:'replace',target,text:''})
  assert.equal(m.snapshot().text,'手改开头')
  await m.run({action:'undo'})
  assert.equal(m.snapshot().text,'手改开头结尾')
})

test('manual overlapping edit, closing and IME invalidate unsafe requests',async()=>{
  const {m}=fixture()
  const {documentTarget}=await m.run(create('原稿'))
  await m.run({action:'replace',target:documentTarget,text:'新稿'})
  m.manual('人工修改')
  await m.save()
  assert.equal((await m.run({action:'undo'})).success,false)
  const old=m.epoch()
  m.close()
  assert.equal((await m.run({action:'reveal',paragraph:1},null,old)).success,false)
  m.set({composing:true})
  const waiting=m.run({action:'replace',target:documentTarget,text:'不能写入'})
  m.set({composing:false})
  assert.equal((await waiting).success,false)
  assert.equal(m.snapshot().text,'人工修改')
})


test('read pages stay bounded; find and state neither show the panel nor change the file',async()=>{
  const {m,files}=fixture()
  const text='前'.repeat(3100)+'尾'
  await m.run(create(text))
  let shows=0
  const show=()=>shows++
  const first=await m.run({action:'read'},show)
  assert.equal(first.next,3000)
  const last=await m.run({action:'read',offset:first.next},show)
  assert.equal(first.text+last.text,text)
  const hit=await m.run({action:'find',query:'尾'},show)
  assert.equal((await m.run({action:'state'},show)).target,hit.target)
  assert.equal(shows,0)
  assert.equal(files.get('父亲.md'),text)
})

test('render failure reports saved document separately; retry open does not create again',async()=>{
  const {m,files}=fixture()
  m.bind({visible:()=>true,reveal:()=>false})
  const result=await m.run(create('正文'),()=>{})
  assert.equal(result.saved,true)
  assert.equal(result.success,false)
  assert.equal(files.size,1)
  m.bind({visible:()=>true,reveal:()=>true})
  assert.ok((await m.run({action:'open',path:'父亲.md'},()=>{})).success)
  assert.equal(files.get('父亲.md'),'正文')
})

test('old actions removed, no implicit empty file or append',async()=>{
  const {m,files}=fixture()
  for(const action of ['append','fill','blank','create'])
    assert.equal((await m.run({action,path:'父亲.md'})).success,false)
  assert.equal(files.size,0)
  const draft=await m.run(create(''))
  assert.ok(draft.success)
  assert.ok((await m.run({action:'replace',target:draft.documentTarget,text:'填入'})).success)
  assert.equal(files.get('父亲.md'),'填入')
})


test('same-turn selections and hand edits do not cancel a pending rewrite; undo restores actual hand text',async()=>{
  const {m,files}=fixture()
  await m.run(create('标题\n旧开头\n后文'))
  const request=m.epoch()
  const {target}=await m.run({action:'find',query:'旧开头'})
  m.select(0,2)
  m.manual('新标题\n旧开头\n后文')
  m.manual('新标题\n人工开头\n后文')
  const result=await m.run({action:'replace',target,text:'AI开头'},null,request)
  assert.equal(result.success,true,result.error)
  assert.equal(files.get('父亲.md'),'新标题\nAI开头\n后文')
  await m.run({action:'undo'})
  assert.equal(m.snapshot().text,'新标题\n人工开头\n后文')
  await m.run({action:'redo'})
  assert.equal(m.snapshot().text,'新标题\nAI开头\n后文')
})


test('whole-document rewrite waits for IME and can undo to latest draft',async()=>{
  const {m}=fixture()
  const {documentTarget}=await m.run(create('初稿'))
  m.set({composing:true})
  const writing=m.run({action:'replace',target:documentTarget,text:'新稿'})
  m.manual('初稿和手动输入')
  m.set({composing:false})
  assert.ok((await writing).success)
  assert.equal(m.snapshot().text,'新稿')
  await m.run({action:'undo'})
  assert.equal(m.snapshot().text,'初稿和手动输入')
})


test('compact quote keeps full prose in chat and target in the editor',async()=>{
  const {m}=fixture()
  const text='电话里就只剩下电，这是后半部分。\n第二行，末尾验证'
  await m.run(create(text+'\n'+text))
  let payload,summary
  const actions={insertQuote(value,info){payload=value;summary=info;return true}}
  m.quote({selectionStart:text.length+1,selectionEnd:text.length*2+1},actions)
  assert.equal(payload,text)
  assert.equal(summary.label,'电话里就只剩下电，这是后半部分。…')
  assert.equal(summary.title,summary.label)
  const {target}=await m.run({action:'state'})
  assert.ok((await m.run({action:'replace',target,text:'新句'})).success)
  assert.equal(m.snapshot().text,text+'\n新句')
  m.quote({selectionStart:0,selectionEnd:8},actions)
  assert.equal(summary.label,'电话里就只剩下电')
})

async function interrupted(){
  const env={fail:true}, {m}=fixture(env)
  await m.run(create('原文'))
  m.manual('暂存稿')
  assert.equal(await m.save(),false)
  assert.equal(env.storage.size,1)
  return env
}
test('quote remains available with unsaved text and preserves save error',async()=>{
  const env=await interrupted(), {m}=fixture(env)
  await m.open('read','父亲.md')
  await m.save()
  let quoted
  m.select(0,3)
  m.quote({selectionStart:0,selectionEnd:3},{insertQuote(text){quoted=text;return true}})
  assert.equal(quoted,'暂存稿')
  assert.equal(m.snapshot().status,'offline')
  assert.equal(m.snapshot().dirty,true)
  assert.ok((await m.run({action:'state'})).target)
})
test('failed save reload and cleanup',async()=>{
  const env=await interrupted(), {m}=fixture(env)
  await m.open('read','父亲.md')
  assert.equal(m.snapshot().text,'暂存稿')
  env.fail=false
  assert.ok(await m.save())
  assert.equal(env.storage.size,0)
  assert.equal(env.files.get('父亲.md'),'暂存稿')
})
test('workspace separation',async()=>{
  const env=await interrupted()
  env.workspace='/b'
  const {m}=fixture(env)
  await m.open('read','父亲.md')
  assert.equal(m.snapshot().text,'原文')
  assert.equal(env.storage.size,1)
})
for(const choice of ['copy','discard','restore'])test('version conflict '+choice,async()=>{
  const env=await interrupted(), {m}=fixture(env)
  env.version='v2'
  await m.open('read','父亲.md')
  assert.equal(m.snapshot().text,'原文')
  assert.equal(m.snapshot().recoveryConflict.text,'暂存稿')
  if(choice==='discard')m.discardStash()
  else assert.ok(await m.recoverStash(choice==='copy'))
  assert.equal(env.files.get('父亲.md'),'原文')
  if(choice==='copy')assert.equal(env.files.get(m.snapshot().path),'暂存稿')
  if(choice==='restore')assert.equal(m.snapshot().text,'暂存稿')
  assert.equal(env.storage.size,choice==='restore'?1:0)
})
test('inflight save keeps newer draft',async()=>{
  const env={}, {m}=fixture(env)
  await m.run(create('原文'))
  m.manual('第一稿')
  const saving=m.save()
  m.manual('第二稿')
  env.version='v2'
  await saving
  const draft=JSON.parse([...env.storage.values()][0])
  assert.equal(draft.text,'第二稿')
  assert.equal(draft.version,'v2')
  await m.save()
  assert.equal(env.storage.size,0)
})
test('undo and redo of separated changes retain intervening hand edit',async()=>{
 const {m,files}=fixture()
 await m.run(create('旧甲\n中间\n旧乙'))
 await m.run({action:'nativeBegin',id:'n',path:'父亲.md'})
 files.set('父亲.md','更新甲\n中间\n更新乙')
 await m.run({action:'nativeEnd',id:'n'})
 m.manual('更新甲\n中间手改\n更新乙')
 assert.ok((await m.run({action:'undo'})).success)
 assert.equal(files.get('父亲.md'),'旧甲\n中间手改\n旧乙')
 assert.ok((await m.run({action:'redo'})).success)
 assert.equal(files.get('父亲.md'),'更新甲\n中间手改\n更新乙')
})
test('state gives physical line range of current quote without reading paragraphs',async()=>{
 const {m}=fixture()
 await m.run(create('标题\n\n目标\n第二行\n总结'))
 m.select(4,10)
 const result=await m.run({action:'state'})
 assert.equal(result.startLine,3);assert.equal(result.endLine,4)
 assert.equal(result.excerpt,'目标\n第二行')
})
test('longText reads only requested range and returns next offset',async()=>{
 const {m}=fixture()
 await m.run(create('长文'+'𠀀'.repeat(4000)))
 assert.equal(m.snapshot().path,'父亲.md')
 const result=await m.run({action:'longText',offset:3000})
 assert.equal(Array.from(result.text).length,1500)
 assert.equal(result.success,true)
 assert.equal(result.next,6000)
})
test('external native read refreshes clean preview to actual bytes',async()=>{
 const {m,files}=fixture()
 await m.run(create('打开时的内容'))
 await m.run({action:'nativeBegin',id:'r',path:'父亲.md',reading:true})
 files.set('父亲.md','读取前的外部更新')
 const result=await m.run({action:'nativeEnd',id:'r',version:'v2'})
 assert.ok(result.success)
 assert.equal(m.snapshot().text,'读取前的外部更新')
 assert.equal(m.snapshot().dirty,false)
})

test('replace only second literal match on one line and preserve undo',async()=>{
 const {m,files}=fixture()
 await m.run(create('自行车，自行车，自行车'))
 assert.ok((await m.run({action:'replace',query:'自行车',occurrence:2,text:'摩托车'})).success)
 assert.equal(files.get('父亲.md'),'自行车，摩托车，自行车')
 await m.run({action:'undo'})
 assert.equal(files.get('父亲.md'),'自行车，自行车，自行车')
})
test('ambiguous, stale or invalid selectors cannot write',async()=>{
 for(const args of [{},{occurrence:0},{occurrence:-1},{occurrence:3},{occurrence:1.5},{query:''},{query:'不存在'},{target:'stale',occurrence:2}]){
  const {m,files}=fixture()
  await m.run(create('甲甲'))
  const result=await m.run({action:'replace',query:'甲',text:'乙',...args})
  assert.ok(!result.success)
  assert.equal(files.get('父亲.md'),'甲甲')
 }
})
