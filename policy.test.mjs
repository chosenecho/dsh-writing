import test from 'node:test'
import assert from 'node:assert/strict'
import {document} from './files.mjs'
test('workspace writes carry the live session sandbox policy and retain read-only denial',async()=>{
 const session={id:'s'},policy={mode:'workspace-write',workspaceRoot:'/selected'}
 const ctx={get:n=>n==='sandboxPolicy'?{resolve:args=>{assert.equal(args.session,session);return policy}}:undefined,sessions:{get:()=>session},workspaceFiles:{scopeOf:()=>({workspaceRoot:'/selected'})},fs:{resolve:(p,o)=>p.startsWith('/')?p:o.cwd+'/'+p,processPath:p=>p,contains:(root,p)=>p.startsWith(root+'/'),stat:async()=>undefined,writeText:async(p,text,intent,signal,actual)=>{assert.equal(actual,policy);if(actual.mode==='read-only')throw Error('denied');return {version:'1'}}}}
 await document(ctx,{sessionId:'s',action:'create',path:'a.md',text:'draft'})
 policy.mode='read-only'
 await assert.rejects(document(ctx,{sessionId:'s',action:'create',path:'a.md',text:'draft'}),/denied/)
 ctx.sessions.get=()=>undefined
 await assert.rejects(document(ctx,{sessionId:'s',action:'create',path:'a.md',text:'draft'}),/session/)
})
