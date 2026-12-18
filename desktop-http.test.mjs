// Actual HTTP handler with only the tool schema constructor substituted.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
let source=await readFile(new URL('./index.mjs',import.meta.url),'utf8')
source=source.replace("import {defineTool} from '@deepseek-ai/dsh-tools'",'const defineTool=x=>x')
source=source.replace(/from '([.][/][^']+)'/g,(_,path)=>'from '+JSON.stringify(new URL(path,import.meta.url).href))
source=source.replace("new URL('./pdf.worker.mjs',import.meta.url)",JSON.stringify(new URL('./pdf.worker.mjs',import.meta.url).href))
const {apply}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
test('editor failure blocks fallback code only in the affected turn',async()=>{
 const hooks=new Map(),session={id:'a'}
 apply({systemPrompt:{section(){},context(){}},on:(n,f)=>hooks.set(n,f),effect:f=>f(),tools:{register(){}},webServer:{register(){}}})
 const event=(type,data)=>hooks.get('session/event')(session,{type,data})
 const check=async(name,s=session)=>(await hooks.get('tools/pre-execute')({name,agent:{session:s}},async()=>({kind:'allow'}))).kind
 for(const text of ['Error: unknown tool "writing_editor"','编辑器未确认','{"success":false}']){
   event('tool/call',{name:'writing_editor',callId:'1'})
   event('tool/result',{message:{toolCallId:'1',content:[{text}]}})
   assert.equal(await check('cua_run_code'),'deny')
   assert.equal(await check('write_file'),'deny')
   assert.equal(await check('writing_editor'),'allow')
   assert.equal(await check('cua_run_code',{id:'b'}),'allow')
   event('turn/end',{})
   assert.equal(await check('cua_run_code'),'allow')
 }
})
test('desktop forwarded POST works and cross-site writes are rejected',async t=>{
 const routes=new Map()
 apply({on(){},effect:f=>f(),tools:{register(){},include(){}},systemPrompt:{section(){},context(){}},
 workspaceFiles:{scopeOf:async()=>null},webServer:{register:r=>routes.set(r.path,r)}})
 const route=routes.get('/ka-writing');assert.equal(route.auth,'required')
 const server=createServer((req,res)=>route.handler(req,res))
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r))})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const post=(headers={},method='POST')=>fetch(origin+'/ka-writing',{method,
 headers:{'Content-Type':'application/json','x-ka-writing':'1',...headers},
 ...(method==='POST'?{body:JSON.stringify({sessionId:'synthetic',action:'poll'})}:{})})
 let response=await post();assert.equal(response.status,200,'desktop forwarded POST');await response.json()
 response=await post({origin,'sec-fetch-site':'same-origin'});assert.equal(response.status,200)
 for(const headers of [{origin:'https://foreign.invalid'},{origin:'null'},{'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-site'},{'x-ka-writing':''}]){
 response=await post(headers);assert.equal(response.status,403)}
 response=await post({},'GET');assert.equal(response.status,403)
})
test('tool is registered before any turn and a lost poll can be retried until claimed',async()=>{
 let tool,route,view
 apply({systemPrompt:{section(){},context(c){view=c}},on(name){assert.notEqual(name,'agent/inbox/claimed')},effect:f=>f(),tools:{register:t=>{tool=t}},webServer:{register:r=>{route=r}}})
 assert.equal(tool.name,'writing_editor')
 const send=async(action,id,extra={})=>{
   let value
   const req={setEncoding(){},method:'POST',headers:{'x-ka-writing':'1'},async *[Symbol.asyncIterator](){yield JSON.stringify({sessionId:'s',action,id,...extra,result:{success:true}})}}
   await route.handler(req,{setHeader(){},writeHead(){return this},end:s=>{value=JSON.parse(s)}})
   return value
 }
 for(const session of [{id:'s'},{id:'s'}]){
   const pending=tool.execute({action:'state'},{agent:{session}})
   const {id}=await send('poll')
   assert.ok(id)
   assert.equal((await send('poll')).id,id)
   assert.equal((await send('claim',id)).claimed,true)
   assert.equal((await send('claim',id)).claimed,false)
   assert.deepEqual(await send('poll'),{})
   await send('ack',id)
   assert.equal(JSON.parse(await pending).success,true)
 }
 const hint=(id='s')=>view.text({session:{id}})
 const poll=(current,extra={})=>send('poll',null,{owner:'main',current,visible:true,...extra})
 await poll('初稿.md',{selection:[1,3],dirty:true,conflict:true,text:'正文'})
 assert.deepEqual(JSON.parse(hint().slice(hint().indexOf('{'))),{path:'初稿.md',selection:[1,3],dirty:true,conflict:true})
 assert.equal(hint('other'),'')
 await poll('新稿.md')
 assert.match(hint(),/新稿/)
 assert.doesNotMatch(hint(),/初稿|selection/)
 await poll('初稿.md',{owner:'second'})
 assert.equal(hint(),'')
 await poll('初稿.md',{owner:'second',visible:false})
 assert.match(hint(),/新稿/)
 await poll(null)
 assert.equal(hint(),'')
})
test('registered native dispatch binds begin and end to one window and checks the actual edit intent',async()=>{
 const hooks=new Map(),session={id:'s'},exec={agent:{session},name:'edit',arguments:{file_path:'稿.md'},token:Symbol()}
 let route,tool
 apply({systemPrompt:{section(){},context(){}},on:(n,f)=>hooks.set(n,f),effect:f=>f(),tools:{register:t=>tool=t},webServer:{register:r=>route=r},
   workspaceFiles:{scopeOf:async()=>({workspaceRoot:'/w'})},fs:{resolve:async p=>({targetKey:p}),stat:async()=>({version:'before'})}})
 assert.ok(!tool.parameters.action.enum.includes('read')&&!tool.parameters.action.enum.includes('find'))
 const send=async(action,id,owner='main',current='稿.md')=>{
   let value
   const req={setEncoding(){},method:'POST',headers:{'x-ka-writing':'1'},async *[Symbol.asyncIterator](){yield JSON.stringify({sessionId:'s',action,id,owner,current,epoch:4,result:{success:true,version:'before'}})}}
   await route.handler(req,{setHeader(){},writeHead(){return this},end:s=>{value=JSON.parse(s)}})
   return value
 }
 await send('poll')
 const pending=hooks.get('tools/execute')(exec,async()=>{
   assert.deepEqual(await hooks.get('fs/edit-intent')({targetKey:'稿.md'},exec,async()=>undefined),{version:'before'})
   assert.equal(await hooks.get('fs/edit-intent')({targetKey:'other'},exec,async()=>undefined),undefined)
   hooks.get('fs/observed')({targetKey:'稿.md'},{kind:'present',version:'after'},exec)
   return {isError:false,value:123}
 })
 for(const action of ['nativeBegin','nativeEnd']){
   await new Promise(r=>setImmediate(r))
   const {id,args}=await send('poll')
   assert.equal(args.action,action)
   if(action==='nativeEnd')assert.equal(args.version,'after')
   assert.ok(!(await send('claim',id,'wrong')).claimed)
   assert.ok((await send('claim',id)).claimed)
   await send('ack',id)
 }
 assert.equal((await pending).value,123)
 assert.ok(tool.description.includes('返回的 file_path'))
})
