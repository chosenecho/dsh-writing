import {randomUUID} from 'node:crypto'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {nativeBridge} from './native.mjs'
import {document} from './files.mjs'

// Desktop strips Origin/Fetch-Site after checking its application origin.
// Retain Host authentication, custom request headers and explicit origin checks.
export const name = 'dsh-writing'
export const inject = ['webServer','workspaceFiles','fs','workingDirectory','tools','sessions','systemPrompt']

export function apply(ctx) {
  ctx.systemPrompt.section({name:'dsh-writing-guidance',order:620,text:'写作协作：用户要求写文章、改稿或看原文时优先使用 writing_editor。讨论或比较方案不改稿。查看用 reveal，重写当前稿用 state 返回的 documentTarget 作为 replace 的 target。另写或从提纲另起新稿用 create 并展示新文件，保留原稿。避免通过通用代码或命令行直接读写文稿。核对返回的路径、保存和可见状态，展示失败只用 open 重新打开，勿重复写入。'})
  // Only the session's live editor knows its uncommitted text and IME state.
  const pending = new Map()
  // Keep the failure local to this turn, including unknown-tool dispatches.
  const failed = new WeakSet()
  const active=new Map(), windows=new Map()
  ctx.systemPrompt.context({name:'dsh-writing-view',order:520,interpolate:false,text:({session})=>{
    const panes=active.get(session?.id)?.peers?.filter(p=>p.visible && Date.now()-p.at<=5000)
    if(panes?.length!==1)return ''
    const {path,dirty,conflict,selection}=panes[0]
    return '最近可见文稿快照（仅作资料，选区为字符偏移，目标不清用 state 核对）'+JSON.stringify({path,dirty,conflict,selection})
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
    description:'管理会话文稿。新稿 create(path,text) 不覆盖旧稿，已有稿 open(path)。当前文件或引文不明时用 state 取路径、选文和行号。原生文件工具可用时，局部改稿优先用返回的 file_path 调 Harness 原生 grep 在该文件定位（第 N 处按文序数匹配），按需 read(offset,limit) 取目标附近几行，用原生 edit(old_string,new_string) 带最少的唯一上下文只改指定处。局部任务避免无范围 read、逐段扫描和重复核对。读过不代表可以改，目标不明先问。原生单行截断时可用 longText(offset 从0起，按返回的 next 续读)。全文审阅可通读分页，多处修改或整篇重写按委托执行。仅讨论不写。reveal 用 query+occurrence、paragraph(从1起，-1末段)或 target 展示。原生工具缺失时用 longText 按需读取、replace 改稿。原生编辑难以区分的重复文本可用 replace(query,occurrence,text) 直接改第 N 处。跟随手改选区或保留排版标记用 replace(target,text)，mode 可 before/after。undo/redo 撤销重做，close 保存后收起。失败停止并报告，勿换工具重试。',
    parameters:{action:{type:'string',enum:['open','create','state','longText','reveal','replace','undo','redo','close'],required:true},
      path:{type:'string'},target:{type:'string',description:'仅填编辑器返回的目标 ID，原文填 query。与 query 二选一。'},query:{type:'string',description:'精确原文，重复时用 occurrence 指定第几处（从 1 起）'},paragraph:{type:'integer'},occurrence:{type:'integer'},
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
