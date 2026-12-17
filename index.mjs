import {randomUUID} from 'node:crypto'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {document} from './files.mjs'

// Desktop strips Origin/Fetch-Site after checking its application origin.
// Retain Host authentication, custom request headers and explicit origin checks.
export const name = 'dsh-writing'
export const inject = ['webServer','workspaceFiles','fs','tools','sessions']

export function apply(ctx) {
  // Only the session's live editor knows its uncommitted text and IME state.
  const pending = new Map()
  // Keep the failure local to this turn, including unknown-tool dispatches.
  const failed = new WeakSet()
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
        /^(?:cua_run_code|run_code|code|bash|shell|powershell|exec_command|apply_patch|write_file|edit_file|write|edit|mcp__.*__call_tool)$/i.test(exec.name))
      return {kind:'deny',reason:'写作编辑器未确认。停止并报告，禁止用代码或其他工具代写文稿。'}
    return next()
  })
  ctx.on('dispose',()=>{for (const job of pending.values()) job.finish('插件已关闭')})
  ctx.effect(()=>ctx.tools.register(defineTool({
    name:'writing_editor',host:'independent',
    description:'直接操作会话文稿。用户委托改稿时实际执行 replace，不只在聊天贴改写。另写一篇时用新文件名 create，保留前稿。已有文件用 open。禁止删除重建或绕过编辑器写稿。未确认时先 state 核实。create(path,text)起草并展示，空稿显式传空串。open(path)打开。state 查看当前文件、可见段落和最近目标。修改用户引文先调用 state，核对 excerpt 后使用 target。documentTarget 指全文。read 按 offset 分页读取或指定 paragraph（非空行），find(query)查原文。reveal 用 paragraph(从1起，-1末段)、query+occurrence(从1起) 或 target 定位高亮。仅讨论不改。replace(target,text) 必须用上述返回的目标，mode=before/after 插入，text为空删除。undo/redo 撤销或重做。close 保存成功后仅收起当前会话写作视图，保存失败保留视图和草稿。结果过期先重读，不用其他工具覆盖。',
    parameters:{action:{type:'string',enum:['open','create','state','read','find','reveal','replace','undo','redo','close'],required:true},
      path:{type:'string'},target:{type:'string'},query:{type:'string'},paragraph:{type:'integer'},occurrence:{type:'integer'},
      offset:{type:'integer'},mode:{type:'string',enum:['before','after','replace']},text:{type:'string'}},
    output:{schema:{type:'string'},render:(_,text)=>[{type:'text',text}]},
    execute(args,{agent}) {
      const sid = agent?.session?.id
      if (!sid || pending.has(sid)) return '编辑器忙或无会话'
      return new Promise(resolve=>{
        const id = randomUUID()
        function finish(message) {
          clearTimeout(timer)
          pending.delete(sid)
          resolve(message)
        }
        const timer=setTimeout(()=>finish((pending.get(sid)?.claimed?'编辑器已接单但未确认结果':'当前会话没有编辑器接单')+'，停止并报告，勿重复操作或用代码代写。'),30000)
        pending.set(sid,{id,args,finish})
      })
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
        const job=pending.get(data.sessionId)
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
          if(!job || job.claimed) return send({})
          return send({id:job.id,args:job.args})
        }
        // Only a live pane may take ownership. Retrying poll cannot replay a write.
        if(data.action==='claim') {
          if(!job || job.id!==data.id || job.claimed) return send({claimed:false})
          job.claimed=true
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
