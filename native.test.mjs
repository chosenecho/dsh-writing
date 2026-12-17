import test from 'node:test'
import assert from 'node:assert/strict'
import {nativeBridge} from './native.mjs'
import {document} from './files.mjs'
test('unchanged editor version skips full content transfer after native read',async()=>{
 const fs={resolve:async p=>p,contains:()=>true,processPath:p=>p,stat:async()=>({type:'file',size:100,version:'v1'}),readBytes:()=>assert.fail('unnecessary full read')}
 assert.deepEqual(await document({...ctx,fs},{sessionId:'s',path:'稿.md',action:'read',version:'v1'}),{unchanged:true,version:'v1'})
})
test('native failure reports the affected session once and keeps the tool result',async()=>{
 const failures=[],exec=call(),result={isError:true}
 const bridge=nativeBridge(ctx,async()=>({success:true}),new Map([['s',{path:'稿.md'}]]),s=>failures.push(s))
 assert.equal(await bridge(exec,async()=>result),result)
 assert.deepEqual(failures,[exec.agent.session])
})
const ctx={workspaceFiles:{scopeOf:async()=>({workspaceRoot:'/work'})},
  fs:{resolve:async(p,{cwd})=>p.startsWith('/')?p:cwd+'/'+p,processPath:p=>p}}
const call=(name='edit',file_path='稿.md')=>({name,arguments:{file_path},agent:{session:{id:'s'}},signal:new AbortController().signal})
test('native bridge preserves arguments and result and saves before dispatch',async()=>{
 const events=[],exec=call(),result={isError:false,value:'native output'}
 const bridge=nativeBridge(ctx,async(sid,args)=>{events.push(args.action);return {success:true}},new Map([['s',{path:'稿.md'}]]))
 assert.equal(await bridge(exec,async()=>{events.push('dispatch');return result}),result)
 assert.deepEqual(events,['nativeBegin','dispatch','nativeEnd'])
 assert.deepEqual(exec.arguments,{file_path:'稿.md'})
})
test('native bridge leaves other files, remote hosts and other tools unchanged',async()=>{
 const bridge=nativeBridge(ctx,()=>{throw Error('must not contact editor')},new Map([['s',{path:'稿.md'}]]))
 for(const exec of [call('read','other.md'),call('grep'),{...call(),host:{id:'remote'}}])
   assert.equal(await bridge(exec,async()=>7),7)
})
test('failed begin prevents dispatch; failed end is not replayed',async()=>{
 let n=0,dispatch=0
 const active=new Map([['s',{path:'稿.md'}]])
 const bridge=nativeBridge(ctx,async()=>({success:false,error:'offline'}),active)
 await assert.rejects(bridge(call(),async()=>{dispatch++}),/offline/)
 assert.equal(dispatch,0)
 const endFails=nativeBridge(ctx,async()=>++n===1?{success:true}:{success:false,error:'unconfirmed'},active)
 await assert.rejects(endFails(call(),async()=>({isError:false})),/unconfirmed/)
 assert.equal(n,2)
})
test('throw and cancellation reconcile once and release file lock',async()=>{
 const events=[],active=new Map([['s',{path:'稿.md'}]])
 const bridge=nativeBridge(ctx,async(sid,args)=>{events.push(args.action);return {success:true}},active)
 await assert.rejects(bridge(call(),async()=>{throw Error('committed then lost reply')}),/lost reply/)
 assert.deepEqual(events,['nativeBegin','nativeEnd'])
 assert.equal(await bridge(call(),async()=>({isError:false})).then(()=>true),true)
})
test('same file operations from different sessions do not race',async()=>{
 let release
 const wait=new Promise(r=>release=r),active=new Map([['s',{path:'稿.md'}],['t',{path:'稿.md'}]])
 const bridge=nativeBridge(ctx,async()=>({success:true}),active)
 const first=bridge(call(),async()=>{await wait;return {isError:false}})
 await new Promise(r=>setTimeout(r,0))
 await assert.rejects(bridge({...call(),agent:{session:{id:'t'}}},async()=>{throw Error('must not run')}),/正在执行/)
 release();await first
})
test('cancelled begin reconciles without dispatch',async()=>{
 const abort=new AbortController(),events=[]
 const bridge=nativeBridge(ctx,async(sid,args)=>{events.push(args.action);if(args.action==='nativeBegin')abort.abort();return {success:true}},new Map([['s',{path:'稿.md'}]]))
 await assert.rejects(bridge({...call(),signal:abort.signal},async()=>{throw Error('must not dispatch')}),{name:'AbortError'})
 assert.deepEqual(events,['nativeBegin','nativeEnd'])
})
test('resolves native relative paths using actual session cwd, not workspace root',async()=>{
 let requests=0
 const context={...ctx,workingDirectory:{ensure:async()=>'/work/chapter'}}
 const bridge=nativeBridge(context,async()=>{requests++;return {success:true}},new Map([['s',{path:'chapter/稿.md'}]]))
 await bridge(call('read','稿.md'),async()=>({isError:false}))
 assert.equal(requests,2)
})
test('scope patch and alternate native editor to the active file, preserve raw argument objects',async()=>{
 const events=[]
 const bridge=nativeBridge(ctx,async(s,a)=>{events.push(a.action);return {success:true}},new Map([['s',{path:'稿.md'}]]))
 for(const [name,args] of [['apply_patch',{input:'*** Begin Patch\n*** Update File: 稿.md\n@@\n-a\n+b\n*** End Patch'}],['str_replace_editor',{command:'view',path:'/work/稿.md'}]]){
   const exec={...call(name),arguments:args}
   await bridge(exec,async()=>{assert.equal(exec.arguments,args);return {isError:false}})
 }
 assert.deepEqual(events,['nativeBegin','nativeEnd','nativeBegin','nativeEnd'])
})
test('stale whole document replacement never runs even when observation policy is disabled',async()=>{
 let version='one'
 const bridge=nativeBridge({...ctx,fs:{...ctx.fs,stat:async()=>({version})}},async()=>({success:true,version}),new Map([['s',{path:'稿.md'}]]))
 const exec=call('read')
 await bridge(exec,async()=>({isError:false}))
 version='two'
 await assert.rejects(bridge({...exec,name:'write'},async()=>assert.fail()),/已变化/)
})
test('same session duplicate windows both save and reconcile the same file',async()=>{
 let active=true,started=0,ended=0,dispatch=0
 const bridge=nativeBridge({...ctx,fs:{...ctx.fs,stat:async()=>({version:'v1'})}},async(s,args)=>{
  if(args.action==='nativeBegin'){started++;return {success:true,version:'v1'}}
  if(args.action==='nativeEnd'){ended++;return {success:true}}
 },new Map([['s',{path:'稿.md',peers:[{path:'稿.md',owner:'one',epoch:1},{path:'稿.md',owner:'two',epoch:1}] }]]))
 await bridge(call(),async()=>{dispatch++;return {isError:false}})
 assert.equal(started,2);assert.equal(ended,2);assert.equal(dispatch,1)
})
test('partial multi-window begin is reconciled before native dispatch is refused',async()=>{
 const actions=[]
 const bridge=nativeBridge({...ctx,fs:{...ctx.fs,stat:async()=>({version:'v1'})}},async(s,args)=>{
   actions.push(args.action)
   return args.action==='nativeBegin'&&actions.length===2?{success:false,error:'second window unavailable'}:{success:true,version:'v1'}
 },new Map([['s',{path:'稿.md',peers:[{path:'稿.md',owner:'one',epoch:1},{path:'稿.md',owner:'two',epoch:1}] }]]))
 await assert.rejects(bridge(call(),async()=>assert.fail()),/second window unavailable/)
 assert.deepEqual(actions,['nativeBegin','nativeBegin','nativeEnd'])
})
test('window-local epochs may differ for the same manuscript version',async()=>{
 let started=0,ended=0
 const bridge=nativeBridge({...ctx,fs:{...ctx.fs,stat:async()=>({version:'v1'})}},async(s,args)=>{
  if(args.action==='nativeBegin'){started++;return {success:true,version:'v1'}}
  if(args.action==='nativeEnd'){ended++;return {success:true}}
 },new Map([['s',{path:'稿.md',peers:[{path:'稿.md',owner:'one',epoch:1},{path:'稿.md',owner:'two',epoch:5}]}]]))
 await bridge(call(),async()=>({isError:false}))
 assert.equal(started,2);assert.equal(ended,2)
})
