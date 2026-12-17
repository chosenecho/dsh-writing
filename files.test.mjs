import test from 'node:test'
import assert from 'node:assert/strict'
import {posix} from 'node:path'
import {document} from './files.mjs'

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
