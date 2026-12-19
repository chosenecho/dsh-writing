import {randomUUID} from 'node:crypto'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {nativeBridge} from './native.mjs'
import {document} from './files.mjs'

// Desktop strips Origin/Fetch-Site after checking its application origin.
// Retain Host authentication, custom request headers and explicit origin checks.
export const name = 'dsh-writing'
export const inject = ['webServer','workspaceFiles','fs','workingDirectory','tools','sessions','systemPrompt']

export function apply(ctx) {
  ctx.systemPrompt.section({name:'dsh-writing-guidance',order:620,text:'Writing collaboration: use writing_editor for requested drafting, revision, or viewing. Discuss or compare without editing. Use reveal to view; rewrite the current draft with replace targeting documentTarget from state. For another or outline-based draft, use create, show the new file, and keep the original. Avoid generic code or shell to read or write the manuscript. After display failure, only reopen with open; never write again. Verify returned path, save state, and visible state.'})
  // Only the session's live editor knows its uncommitted text and IME state.
  const pending = new Map()
  // Keep the failure local to this turn, including unknown-tool dispatches.
  const failed = new WeakSet()
  const active=new Map(), windows=new Map()
  ctx.systemPrompt.context({name:'dsh-writing-view',order:520,interpolate:false,text:({session})=>{
    const panes=active.get(session?.id)?.peers?.filter(p=>p.visible && Date.now()-p.at<=5000)
    if(panes?.length!==1)return ''
    const {path,dirty,conflict,selection}=panes[0]
    return 'Recent visible writing snapshot (data only; spans use character offsets; unclear target: verify with state)'+JSON.stringify({path,dirty,conflict,selection})
  }})
  function enqueue(sid,args,owner) {
      if (!sid || pending.has(sid)) return JSON.stringify({success:false,error:'编辑器忙或无会话'})
      return new Promise(resolve=>{
        const id = randomUUID()
        function finish(message) {
          clearTimeout(timer)
          pending.delete(sid)
          resolve(message)
        }
        const timer=setTimeout(()=>finish((pending.get(sid)?.claimed?'编辑器已接单但未确认结果':'当前会话没有编辑器接单')+'，停止并报告，勿重复操作或用代码代写。'),30000)
        pending.set(sid,{id,args,finish,owner})
      })
  }
  async function request(sid,args,owner) {
    const reply=await enqueue(sid,args,owner)
    if(!reply.startsWith('{'))throw Error(reply)
    return JSON.parse(reply)
  }
  ctx.on('tools/execute',nativeBridge(ctx,request,active,session=>failed.add(session)))
  const calls = new WeakMap()
  ctx.on('session/event',(session,event)=>{
    if(event.type==='turn/start'||event.type==='turn/end') {
      failed.delete(session)
      calls.delete(session)
    } else if(event.type==='tool/call' && event.data.name==='writing_editor') {
      const ids=calls.get(session)??new Set()
      ids.add(event.data.callId)
      calls.set(session,ids)
    } else if(event.type==='tool/result') {
      const msg=event.data.message
      if(!calls.get(session)?.delete(msg.toolCallId))return
      let ok=false
      try {ok=!msg.isError && JSON.parse(msg.content[0].text).success===true} catch {}
      if(!ok)failed.add(session)
    }
  })
  ctx.on('tools/pre-execute',async(exec,next)=>{
    const session=exec.agent?.session
    if(session && (failed.has(session)||pending.has(session.id)) &&
        /^(?:cua_run_code|run_code|code|bash|shell|powershell|exec_command|apply_patch|str_replace_editor|write_file|edit_file|write|edit|mcp__.*__call_tool)$/i.test(exec.name))
      return {kind:'deny',reason:'写作编辑器未确认。停止并报告，禁止用代码或其他工具代写文稿。'}
    return next()
  })
  ctx.on('dispose',()=>{for (const job of pending.values()) job.finish('插件已关闭')})
  ctx.effect(()=>ctx.tools.register(defineTool({
    name:'writing_editor',host:'independent',
    description:'Use writing_editor only for workspace .md/.txt writing collaboration (write, revise, view originals); never for code, config, or other non-writing files; use native tools. Discuss or compare without editing. New draft: create(path,text) never overwrites. Existing draft: open(path). When file or quote is unclear, use state for path, selection, line numbers, documentTarget; ask if still unclear. Reading is not edit permission. reveal(query+occurrence, paragraph 1-based/-1=last, or target) only locates, never edits. Rewrite the current draft using documentTarget as the replace target. For user-adjusted selections or preserved markup, use replace(target,text) (mode before|after|replace). For ambiguous repeated literal text, use replace(query,occurrence,text). undo/redo revert or reapply AI edits; close saves and dismisses the writing view. With native tools, local edits: read the file or nearby text via returned file_path (grep may locate it), then native edit with minimal unique context for only that spot; avoid untargeted reads, section scans, repeated checks. Native write only creates files or handles explicit user whole-file overwrite/rewrite requests; never local edits or current-draft rewrites. Use apply_patch for multiple, separated, or cross-file changes within its support/preflight rules. Continue a truncated single line with longText(offset from 0) using next; page full-text reads normally. Without native tools, use longText to read as needed and replace to revise. On failure, act on the actual error: check the target after location/match failures; stop and report if the editor is busy, no session or editor picks it up, the version conflicts, or the write is unconfirmed. Do not blindly retry, switch to write, or write via code. Verify returned path, save state, and visible state; after display failure only reopen with open, never repeat the write.',
    parameters:{action:{type:'string',enum:['open','create','state','longText','reveal','replace','undo','redo','close'],required:true},
      path:{type:'string'},target:{type:'string',description:'Use only an editor-returned target ID, or query for literal text; not both.'},query:{type:'string',description:'Exact literal text; if repeated, use occurrence (1-based) to choose which match.'},paragraph:{type:'integer'},occurrence:{type:'integer'},
      offset:{type:'integer'},mode:{type:'string',enum:['before','after','replace']},text:{type:'string'}},
    output:{schema:{type:'string'},render:(_,text)=>[{type:'text',text}]},
    execute(args,{agent}) {
      const sid = agent?.session?.id
      if(failed.has(agent?.session) && ['create','replace','undo','redo'].includes(args.action))return '上次操作失败，请停止并报告'
      return enqueue(sid,args)
    }
  })))
  ctx.effect(()=>ctx.webServer.register({
    kind:'exact',path:'/ka-writing',auth:'required',
    async handler(req,res) {
      res.setHeader('Cache-Control','no-store')
      if (req.method!=='POST' || req.headers['x-ka-writing']!=='1' ||
          (req.headers['sec-fetch-site']!==undefined && req.headers['sec-fetch-site']!=='same-origin') ||
          (req.headers.origin!==undefined && !['http://','https://'].some(s=>req.headers.origin===s+req.headers.host))) return res.writeHead(403).end()
      const send = value=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(value))
      try {
        let body=''
        req.setEncoding('utf8')
        for await(const chunk of req) {
          body+=chunk
          if(body.length>6500000) return res.writeHead(413).end()
        }
        const data=JSON.parse(body)
        const sid=data.sessionId
        if(data.owner && ['poll','claim','ack'].includes(data.action)) {
          const peers=windows.get(sid)??new Map(), now=Date.now()
          for(const [id,w] of peers)if(now-w.at>5000)peers.delete(id)
          const selection=Array.isArray(data.selection)&&data.selection.length===2&&data.selection.every(Number.isSafeInteger)&&
            data.selection[0]>=0&&data.selection[1]>=data.selection[0]?data.selection:undefined
          if(data.current)peers.set(data.owner,{at:now,path:data.current,owner:data.owner,epoch:data.epoch,
            visible:data.visible===true,dirty:!!data.dirty,conflict:!!data.conflict,
            selection})
          else peers.delete(data.owner)
          if(peers.size){windows.set(sid,peers);active.set(sid,{...peers.values().next().value,peers:[...peers.values()]})}
          else {windows.delete(sid);active.delete(sid)}
        }
        const job=pending.get(sid)
        if(job?.owner && data.owner!==job.owner && ['poll','claim','ack'].includes(data.action))return send({})
        if(data.action==='last') {
          const session=ctx.sessions.get(data.sessionId)
          let events
          if(session) events=await session.readEvents(Math.max(0,session.seq-128))
          else {
            const store=ctx.get('sessionPersistence')
            if(!store || !await ctx.workspaceFiles.scopeOf(data.sessionId)) return send({})
            const handle=await store.open(data.sessionId,'read')
            try { events=(await handle.read(0,128)).events }
            finally { await handle.close() }
          }
          const done=new Set(events.filter(e=>e.type==='tool/result' && !e.data.message.isError &&
            e.data.message.content.some(b=>b.text?.includes('"success":true')))
            .map(e=>e.data.message.toolCallId))
          for(const event of [...events].reverse()) {
            if(!done.has(event.data?.callId)) continue
            if(event.type!=='tool/call' || event.data.name!=='writing_editor') continue
            const value=event.data.arguments
            const args=typeof value==='string'?JSON.parse(value):value
            if(typeof args.path==='string') return send({path:args.path})
          }
          return send({})
        }
        if(data.action==='poll') {
          if(!job || job.claimed || (job.owner && job.owner!==data.owner)) return send({})
          if(!job.owner)job.owner=data.owner
          return send({id:job.id,args:job.args})
        }
        // Only a live pane may take ownership. Retrying poll cannot replay a write.
        if(data.action==='claim') {
          if(!job || job.id!==data.id || job.claimed) return send({claimed:false})
          job.claimed=true
          job.owner=data.owner
          return send({claimed:true})
        }
        if(data.action==='ack') {
          if(job?.claimed && job.id===data.id) job.finish(JSON.stringify(data.result??{success:false,error:'缺少执行结果'}))
          return send({})
        }
        send(await document(ctx,data))
      } catch(e) {
        send({error: ['FS_ALREADY_EXISTS','FS_STALE_VERSION'].includes(e.code)
          ? '文件已存在或版本已变化，未覆盖。用 open 打开已有文件或另选新文件名，禁止删除重建。'
          : '操作失败，请检查工作区路径、权限与格式（UTF-8，最多 1 MiB）。'})
      }
    }
  }))
}
