// Only coordinate a live local manuscript. Leave tool arguments, permissions and results to Harness.
import {randomUUID} from 'node:crypto'

function paths(name,a) {
  if(['read','write','edit'].includes(name))return [a?.file_path]
  if(name==='str_replace_editor')return [a?.path]
  if(name==='apply_patch' && typeof a?.input==='string')
    return [...a.input.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to):\s*(.+)$/gm)].map(m=>m[1].trim())
  return []
}

export function nativeBridge(ctx,request,active,onFailure=()=>{}) {
  const locks=new Set(), operations=new WeakMap(), reads=new WeakMap()
  const key=p=>p.targetKey??ctx.fs.processPath(p)
  const operation=(target,actor)=>{
    const op=operations.get(actor?.token??actor)
    if(op && op.file===key(target))return op
  }
  for(const kind of ['write','edit','delete'])ctx.on?.('fs/'+kind+'-intent',async(target,actor,next)=>{
    const prior=await next(), op=operation(target,actor)
    if(!op?.version)return prior
    if(prior && prior.version!==op.version)throw Error('宿主观察版本与文稿不符，已停止')
    return prior??(kind==='write'?{kind:'replaceIfVersion',version:op.version}:{version:op.version})
  })
  ctx.on?.('fs/observed',(target,info,actor)=>{
    const op=operation(target,actor)
    if(op && info.kind==='present')op.observed=info.version
  })
  return async (exec,next)=>{
    const session=exec.agent?.session,sid=session?.id,a=exec.arguments
    if(exec.host || !sid || !active.has(sid))return next()
    const names=paths(exec.name,a).filter(p=>typeof p==='string')
    if(!names.length)return next()
    const scope=await ctx.workspaceFiles.scopeOf(sid)
    if(!scope)throw Error('无法核对文稿工作区')
    const cwd=exec.name==='str_replace_editor'?undefined:ctx.workingDirectory?await ctx.workingDirectory.ensure(exec.agent,exec.signal):scope.workspaceRoot
    const files=new Map()
    for(const path of names){
      const target=await ctx.fs.resolve(path,{cwd,signal:exec.signal})
      files.set(key(target),target)
    }
    const current=active.get(sid)
    if(!current)return next()
    const matches=[]
    for(const pane of current.peers??[current]){
      const file=key(await ctx.fs.resolve(pane.path,{cwd:scope.workspaceRoot,signal:exec.signal}))
      if(files.has(file))matches.push({...pane,file})
    }
    if(!matches.length)return next()
    // Epochs are local to each window. Check each against its own nativeBegin.
    const {file}=matches[0]
    if(matches.some(p=>p.at && Date.now()-p.at>5000))throw Error('编辑器未连接，请先核对文稿')
    if(locks.has(file))throw Error('文稿正在执行文件操作，停止并报告')
    locks.add(file)
    const id=randomUUID(),token=exec.token??exec,op={file}
    const reading=exec.name==='read'||(exec.name==='str_replace_editor' && a.command==='view')
    const begun=[]
    async function end(error){
      const started=begun.splice(0),failures=[]
      for(const pane of started){
        try {
          const reply=await request(sid,{action:'nativeEnd',id,failed:error,version:op.observed,committed:!reading && !!op.observed},pane.owner)
          if(!reply.success)throw Error(reply.error||'文件操作已执行，编辑器同步未确认，勿重复写入')
        } catch(e){failures.push(e)}
      }
      if(failures.length)throw Error(failures.map(e=>e.message).join('；'))
    }
    try {
      exec.signal?.throwIfAborted()
      for(const pane of matches){
        const begin=await request(sid,{action:'nativeBegin',id,path:pane.path,epoch:pane.epoch,reading},pane.owner)
        if(!begin.success)throw Error(begin.error||'编辑器未确认保存')
        begun.push(pane)
        if(pane.owner && !begin.version)throw Error('编辑器缺少文件版本')
        if(op.version && op.version!==begin.version)throw Error('多个编辑窗口的版本不一致，请重新打开文稿')
        op.version=begin.version
      }
      exec.signal?.throwIfAborted()
      const prior=reads.get(session)
      if(!reading && prior?.file===file && prior.version!==op.version && (exec.name==='write'||a.command==='insert'||a.replace_all))throw Error('读取后文稿已变化，未覆盖')
      if(op.version && (await ctx.fs.stat(files.get(file),exec.signal)).version!==op.version)throw Error('磁盘版本已变，未执行文件操作')
      operations.set(token,op)
      const result=await next()
      await end(result.isError)
      if(result.isError)onFailure(session)
      if(!result.isError){
        if(reading)reads.set(session,{file,version:op.observed??op.version})
        else reads.delete(session)
      }
      return result
    } catch(e) {
      onFailure(session)
      if(begun.length)await end(true)
      throw e
    } finally {
      operations.delete(token)
      locks.delete(file)
    }
  }
}
