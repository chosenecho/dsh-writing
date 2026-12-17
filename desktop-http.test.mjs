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
test('desktop forwarded POST works and cross-site writes are rejected',async t=>{
 const routes=new Map()
 apply({on(){},effect:f=>f(),tools:{register(){},include(){}},systemPrompt:{context(){}},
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
