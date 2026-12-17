import test from 'node:test'
import assert from 'node:assert/strict'
import {posix} from 'node:path'
import {document} from './files.mjs'

test('列表只返回当前工作区的文稿路径，保留子目录以区分同名稿件',async()=>{
  const entry=(name,type='file',target='/work/'+name)=>({name,type,target})
  const fs={resolve:path=>path,contains:(root,path)=>path.startsWith(root+'/'),
    listDir:path=>{
      if(path==='/work/小说') return [entry('初稿.txt','file','/work/小说/初稿.txt')]
      assert.equal(path,'/work')
      return [entry('初稿.txt'),entry('随笔.MD'),entry('小说','directory'),entry('图.png'),
        entry('.git','directory'),entry('外部.md','file','/outside/a.md'),{...entry('大.md'),size:1048577}]
    }}
  const ctx={fs,workspaceFiles:{scopeOf:id=>id==='s'?{workspaceRoot:'/work'}:undefined}}
  const list=()=>document(ctx,{action:'list',sessionId:'s'})
  assert.deepEqual((await list()).paths,['初稿.txt','随笔.MD','小说/初稿.txt'])
  await assert.rejects(document(ctx,{action:'list',sessionId:'other'}),/scope/)
  fs.listDir=()=>[]
  assert.deepEqual(await list(),{paths:[]})
  fs.listDir=()=>{throw Error('denied')}
  await assert.rejects(list(),/denied/)
})

function fixture(){
  const files=new Map()
  let revision=0
  const fs={
    resolve:(path,{cwd='/'}={})=>posix.resolve(cwd,path),
    processPath:path=>path,
    contains:(root,path)=>path.startsWith(root+'/'),
    stat:async path=>files.get(path),
    readBytes:path=>Buffer.from(files.get(path).text),
    writeText(path,text,intent){
      if (intent.kind==='createIfAbsent') assert(!files.has(path))
      else {
        assert.equal(intent.kind,'replaceIfVersion')
        assert.equal(intent.version, files.get(path).version)
      }
      const version=String(++revision)
      files.set(path,{type:'file',version,text})
      return {version}
    }
  }
  const ctx={fs,workspaceFiles:{scopeOf:id=>id==='s'?{workspaceRoot:'/work'}:undefined}}
  return data=>document(ctx,{sessionId:'s',path:'写作/a.md',...data})
}

test('create, reopen, guard duplicate and stale writes',async()=>{
  const call=fixture()
  const first=await call({action:'create',text:'原稿'})
  await assert.rejects(call({action:'create',text:''}))
  assert.deepEqual(await call({action:'read'}),{...first,text:'原稿',workspaceId:'/work'})
  await call({action:'save',...first,text:'新稿'})
  await assert.rejects(call({action:'save',...first,text:'旧稿'}))
  assert.equal((await call({action:'read'})).text,'新稿')
})

test('reject invalid scope, path, content and missing guard',async()=>{
  const call=fixture()
  for(const data of [{sessionId:'x'},{path:'../a.md'},{path:'/work2/a.txt'},{path:'a.js'},
    {text:'a\0b'},{text:'字'.repeat(360000)},{action:'save'}])
    await assert.rejects(call({action:'create',text:'',...data}))
})
