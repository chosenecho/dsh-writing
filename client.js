window.__ModuleLoader__.load({
  id:'dsh-writing',
  factory(require) {
    const {createElement:h,useLayoutEffect,useEffect,useRef,useState,useSyncExternalStore}=require('react')
    const editors=new Map()
    function editor(sessionId) {
      if(editors.has(sessionId)) return editors.get(sessionId)
      const listeners=new Set()
      let state={path:'',text:'',status:'',dirty:false,workspaceId:''}, timer, saving, stashTimer
      const stashKey=(workspace,path)=>'dsh-writing-stash:'+encodeURIComponent(workspace)+':'+encodeURIComponent(path)
      // Each live editor owns one key per file, including duplicated tabs.
      const owner=crypto.randomUUID()
      let activeDraft
      function readStashes(workspace,path){
        const base=stashKey(workspace,path), keys=[base], drafts=[]
        try {
          for(let i=0;i<localStorage.length;i++) {
            const key=localStorage.key(i)
            if(key?.startsWith(base+':'))keys.push(key)
          }
          for(const key of keys) {
            const raw=localStorage.getItem(key)
            if(raw===null)continue
            try {
              const draft=JSON.parse(raw)
              if(typeof draft?.text!=='string'||typeof draft.version!=='string')throw Error('invalid draft')
              drafts.push({...draft,key,raw})
            } catch {set({stashUnavailable:true})}
          }
        } catch {set({stashUnavailable:true})}
        return drafts.sort((a,b)=>b.updatedAt-a.updatedAt)
      }
      function clearStash(draft){
        if(!draft)return true
        try {
          if(localStorage.getItem(draft.key)===draft.raw)localStorage.removeItem(draft.key)
          return true
        } catch {set({stashUnavailable:true});return false}
      }
      function flushStash(){
        clearTimeout(stashTimer)
        const {dirty,path,workspaceId,version,text}=state
        if(!dirty || !workspaceId || !version)return
        try {
          const key=stashKey(workspaceId,path)+':'+owner
          const raw=JSON.stringify({sessionId,version,text,updatedAt:Date.now()})
          localStorage.setItem(key,raw)
          const previous=activeDraft
          activeDraft={key,raw}
          if(previous && previous.key!==key)clearStash(previous)
          else if(state.stashUnavailable)set({stashUnavailable:false})
        } catch {set({stashUnavailable:true})}
      }
      function recovery(drafts){
        return {drafts,recoveryConflict:drafts[0]??null}
      }
      function set(change) {
        if(Object.hasOwn(change,'status')&&!Object.hasOwn(change,'error'))change.error=false
        state={...state,...change}
        listeners.forEach(fn=>fn())
        if('text' in change || !state.dirty){
          clearTimeout(stashTimer)
          if(state.dirty)stashTimer=setTimeout(flushStash,120)
        }
      }
      async function call(action,data={}) {
        const response=await fetch('/ka-writing',{method:'POST',headers:{'Content-Type':'application/json','X-KA-Writing':'1'},
          body:JSON.stringify({sessionId,action,owner,current:state.path,epoch,...data,
            ...(['poll','claim','ack'].includes(action) && {visible:!!view?.visible(),dirty:!!state.dirty,
              conflict:!!state.nativeConflict,selection:state.selected?[state.selected.start,state.selected.end]:undefined})}),
          signal:AbortSignal.timeout(10000)}).catch(e=>{
            if(e.name==='TypeError'||e.name==='TimeoutError')throw Error('连接失败，请检查文稿保存状态')
            throw e
          })
        if(!response.ok) throw Error('连接失败，请重试')
        const result=await response.json()
        if(result.error) throw Error(result.error)
        return result
      }
      async function save() {
        clearTimeout(timer)
        if(state.nativeConflict)return false
        if(saving) return (await saving) && save()
        if(!state.dirty) return true
        if(state.composing || state.busy) return false
        const {text,path,version,eol,bom}=state
        flushStash()
        set({status:'保存中…',saving:true})
        saving=call('save',{text:bom+text.replace(/\n/g,eol),path,version}).then(result=>{
          const dirty=state.text!==text
          set({dirty,version:result.version,status:dirty?'未保存':'已保存'})
          if(!dirty){clearStash(activeDraft);activeDraft=null}
          else flushStash()
          return true
        }).catch(e=>{set({status:e.message,error:true});return false}).finally(()=>{saving=null;set({saving:false})})
        return saving
      }
      let focus, full, history=[], cursor=0, view, epoch=0, native
      const targets=new Map()
      const token=()=>crypto.randomUUID()
      function invalidate() {
        targets.clear()
        focus=null
        full=token()
        history=[]
        cursor=0
      }
      function paragraphs() {
        return [...state.text.matchAll(/[^\n]+/gu)].filter(m=>m[0].trim())
      }
      function range(start,end) {
        const r={start,end,target:token()}
        targets.set(r.target,r)
        if(targets.size>64) targets.delete(targets.keys().next().value)
        return r
      }
      const splitsPair=i=>state.text.charCodeAt(i)>=0xdc00 && state.text.charCodeAt(i)<=0xdfff &&
        state.text.charCodeAt(i-1)>=0xd800 && state.text.charCodeAt(i-1)<=0xdbff
      const safeEnd=i=>splitsPair(i)?i-1:i
      function describe(r) {
        if(!r) return {}
        const line=i=>state.text.slice(0,i).split('\n').length
        return {startLine:line(r.start),endLine:line(Math.max(r.start,r.end-1)),target:r.target,excerpt:state.text.slice(r.start,safeEnd(Math.min(r.end,r.start+360))),length:r.end-r.start}
      }
      function locate({query,occurrence,paragraph,target}) {
        if(target) {
          if(targets.has(target)) return targets.get(target)
          if(target===full) return {start:0,end:state.text.length,target}
          throw Error('目标已过期，请重新定位')
        }
        if(paragraph!==undefined) {
          const list=paragraphs(), item=list[paragraph===-1?list.length-1:paragraph-1]
          if(!item) throw Error('没有该段落')
          return range(item.index,item.index+item[0].length)
        }
        if(query) {
          let i=-1, n=0
          while((i=state.text.indexOf(query,i<0?0:i+query.length))!==-1) {
            n++
            if(occurrence===n) return range(i,i+query.length)
            if(!occurrence && n===1 && state.text.indexOf(query,i+query.length)===-1) return range(i,i+query.length)
          }
          if(n>1 && !occurrence) throw Error('共匹配 '+n+' 处，请明确 occurrence 后定位')
          throw Error('未找到对应文字')
        }
        if(focus) return focus
        throw Error('请先定位文稿中的目标')
      }
      function select(start,end) {
        if(start===end || state.busy) {if(state.selected)set({selected:false});return}
        if(state.selected && focus?.start===start && focus.end===end) return
        focus=range(start,end)
        set({mark:null,selected:{start,end}})
      }
      function manual(text) {
        if(text===state.text) return
        // Keep only operations whose location survives a non-overlapping manual change.
        const old=state.text
        let a=0,b=old.length,c=text.length
        while(a<b && a<c && old[a]===text[a]) a++
        while(b>a && c>a && old[b-1]===text[c-1]) {b--;c--}
        // Map outstanding targets through the changed interval [a,b) -> [a,c).
        // AI wins inside its requested span, without replacing unrelated edits.
        for(const r of targets.values()) {
          if(r.start===r.end && r.start===a && b===a) r.end=c
          else if(b<=r.start){r.start+=c-b;r.end+=c-b}
          else if(a<r.end){
            // A local request cannot acquire text from outside its original span.
            if(a<r.start || b>r.end || (a===r.start && b===r.end && c===a)) {
              targets.delete(r.target)
              if(focus===r) focus=null
            } else r.end+=c-b
          }
        }
        const inserted=text.slice(a,c)
        history.length=cursor
        for(let i=cursor-1;i>=0;i--) {
          const h=history[i]
          if(b<=h.start && a<h.start) h.start+=c-b
          // A deletion leaves a zero-width anchor. Only edits strictly past it are disjoint.
          else if(a>=h.start+h.after.length && a>h.start) {
            a+=h.before.length-h.after.length
            b+=h.before.length-h.after.length
          } else if(h.native && a>h.start && b<h.start+h.after.length) {
            // Map a later hand edit through unchanged lines between patch hunks.
            const left=h.after.lastIndexOf('\n',a-h.start-1)+1
            const right=h.after.indexOf('\n',b-h.start)
            const anchor=h.after.slice(left,right)
            const pos=h.before.indexOf('\n'+anchor+'\n')
            if(!left || right<0 || !anchor || pos<0 || pos!==h.before.lastIndexOf('\n'+anchor+'\n') ||
                h.after.indexOf('\n'+anchor+'\n')!==h.after.lastIndexOf('\n'+anchor+'\n')) {
              history.splice(0,i+1);cursor=history.length;break
            }
            h.after=h.after.slice(0,a-h.start)+inserted+h.after.slice(b-h.start)
            a+=pos+1-left;b+=pos+1-left
            h.before=h.before.slice(0,a-h.start)+inserted+h.before.slice(b-h.start)
          } else {
            history.splice(0,i+1)
            cursor=history.length
            break
          }
        }
        change(text,null,true)
      }
      function change(text,mark,manualLast=false) {
        if(!manualLast){
          targets.clear()
          targets.set(mark.target,mark)
          focus=mark
          full=token()
        }
        set({text,mark,manualLast,selected:false,dirty:true,status:'未保存',canUndo:cursor>0,canRedo:cursor<history.length})
        clearTimeout(timer)
        timer=setTimeout(save,600)
      }
      async function applyEdit(action,args={}) {
        if(!state.path) throw Error('未打开文稿')
        let start,before,after
        if(action==='replace') {
          if(typeof args.text!=='string') throw Error('需要有效目标与替换文字')
          const {target,query,occurrence}=args
          if(query!==undefined || occurrence!==undefined) {
            if(target!==undefined || !query || typeof query!=='string' ||
               (occurrence!==undefined && (!Number.isSafeInteger(occurrence) || occurrence<1)))
              throw Error('请单独指定精确原文和有效序号')
          } else if(!target) throw Error('需要有效目标与替换文字')
          const r=locate({target,query,occurrence})
          start=args.mode==='after'?r.end:r.start
          before=args.mode==='before'||args.mode==='after'?'':state.text.slice(r.start,r.end)
          after=args.text.replace(/\r\n?/g,'\n')
          if(view?.replacement && args.target!==full && before) {
            const adjusted=view.replacement(start,start+before.length,after)
            start=adjusted.start
            before=state.text.slice(start,adjusted.end)
            after=adjusted.value
          }
          if(before===after) throw Error('内容没有变化')
          history.splice(cursor,Infinity,{start,before,after})
          if(history.length>20) history.shift()
          cursor=history.length
        } else {
          const undo=action==='undo'
          const h=history[undo?cursor-1:cursor]
          if(!h) throw Error('没有可安全恢复的修改')
          start=h.start
          before=undo?h.after:h.before
          after=undo?h.before:h.after
          if(state.text.slice(start,start+before.length)!==before) throw Error('原文变化，无法恢复')
          cursor+=undo?-1:1
        }
        change(state.text.slice(0,start)+after+state.text.slice(start+before.length),range(start,start+after.length))
        if(!await save()) throw Error(state.status)
      }
      async function open(action,path,initial='',manualIntent=true) {
        if(!['read','create','copy'].includes(action) || state.busy || state.composing || !path) return false
        if(action!=='copy' && !(state.nativeConflict && !state.dirty) && !(await save())) return false
        if(state.busy || state.composing || saving || (state.dirty && action!=='copy')) return false
        if(manualIntent)epoch++
        const openingEpoch=epoch
        clearTimeout(timer)
        flushStash()
        set({busy:true,status:'正在打开…'})
        try {
          const source=action==='copy'?state.text:initial
          const result=await call(action==='read'?'read':'create',{path,text:source})
          if(openingEpoch!==epoch)throw Error('文稿已关闭或切换，未重新展示。请核对已写入文件。')
          const raw=result.text??source
          set({nativeConflict:false,filePath:result.filePath??path})
          if(action==='copy')clearStash(activeDraft)
          activeDraft=null
          const drafts=action==='read'?readStashes(result.workspaceId,path):[]
          try { sessionStorage.setItem('writing:'+sessionId,path) } catch {}
          invalidate()
          set({path,...recovery([]),workspaceId:result.workspaceId,source:false,text:raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'),bom:raw.startsWith('\uFEFF')?'\uFEFF':'',
            eol:raw.includes('\r\n')?'\r\n':'\n',version:result.version,dirty:false,status:'已保存',canUndo:false,canRedo:false,mark:null,selected:false})
          const candidates=drafts.filter(d=>d.text!==state.text)
          const stash=candidates[0]
          if(candidates.length===1 && stash.sessionId===sessionId && stash.version===result.version) {
            activeDraft=stash
            set({text:stash.text,dirty:true,status:'已恢复未保存暂存',mark:null})
          } else if(stash) {
            set({...recovery(candidates),status:'发现本地暂存，已保留正式文件'})
          }
          return true
        } catch(e) {set({status:e.message,error:true});return false}
        finally {set({busy:false})}
      }
      async function recoverStash(asCopy){
        const {recoveryConflict:stash,path,drafts}=state
        if(!stash || state.busy || state.composing)return false
        if(state.dirty || saving){set({status:'请先保存当前修改'});return false}
        if(asCopy){
          const copy=path.replace(/([.][^.]+)$/,'-恢复-'+Date.now()+'$1')
          if(!await open('create',copy,stash.text))return false
          return clearStash(stash)
        }
        invalidate()
        activeDraft=stash
        set({text:stash.text,dirty:true,status:'已恢复本地暂存，保存后将覆盖现有文件',...recovery(drafts.filter(d=>d!==stash)),mark:null,selected:false,canUndo:false,canRedo:false})
        flushStash()
        return true
      }
      function discardStash(){
        if(state.busy || !state.recoveryConflict || !clearStash(state.recoveryConflict))return
        set({...recovery(state.drafts.filter(d=>d!==state.recoveryConflict)),status:state.dirty?'未保存':'已丢弃本地暂存'})
        flushStash()
      }
      function quote(area,actions) {
        const {selectionStart:start,selectionEnd:end}=area
        const text=area.plain??state.text.slice(start,end)
        if(!text.trim()) return set({status:'请先选中文字'})
        const quoted=range(start,end)
        // The editor owns the target. Only selected prose goes into chat.
        const segments=new Intl.Segmenter(undefined,{granularity:'grapheme'})
        let preview='',count=0
        for(const {segment} of segments.segment(text.trim().replace(/\s+/gu,' '))) {
          if(++count>16){preview+='…';break}
          preview+=segment
        }
        const summary={label:preview,title:preview,body:''}
        if(!actions?.insertQuote(text,summary))
          return set({status:'请切换到普通对话模式再引用'})
        focus=quoted
        set({selected:false})
      }
      function ready() {
        if(!state.composing && !state.busy) return Promise.resolve()
        return new Promise((resolve,reject)=>{
          const finish=()=>{
            if(state.composing || state.busy) return
            clearTimeout(timeout)
            listeners.delete(finish)
            resolve()
          }
          const timeout=setTimeout(()=>{
            listeners.delete(finish)
            reject(Error('输入法或文件载入等待超时，请重试'))
          },8000)
          listeners.add(finish)
        })
      }
      async function run(args,show,expected=epoch,hide) {
        const {action,path}=args
        const check=()=>{if(expected!==epoch) throw Error('文稿已关闭或切换，请核对目标文件')}
        const result=()=>({path:state.path,file_path:state.filePath,characters:Array.from(state.text).length,saved:!!state.path&&!state.dirty,
          visible:!!view?.visible(),canUndo:cursor>0,canRedo:cursor<history.length})
        try {
          if(action==='nativeBegin') {
            if(native)throw Error('文稿已有文件操作')
            await ready();check()
            if(path!==state.path || (args.epoch!==undefined && args.epoch!==epoch))throw Error('文稿已切换')
            if(!await save() || state.dirty)throw Error(state.status||'未能保存')
            check()
            native={id:args.id,text:state.text,path:state.path,epoch,reading:args.reading}
            native.timeout=setTimeout(()=>{
              native=null
              set({busy:false,nativeInput:false,nativeConflict:true,error:true,status:'文件操作未确认，请核对磁盘和本地手稿'})
            },45000)
            native.timeout.unref?.()
            clearTimeout(timer)
            // busy protects only the short native dispatch, never model thinking.
            set({busy:true,nativeInput:true})
            return {success:true,version:state.version}
          }
          if(action==='nativeEnd') {
            if(!native || native.id!==args.id)throw Error('文件操作身份不符，未同步')
            const operation=native
            clearTimeout(operation.timeout)
            try {
              const result=await call('read',{path:operation.path,version:operation.reading?state.version:undefined})
              if(epoch!==operation.epoch || state.path!==operation.path)throw Error('文件操作已执行，文稿已关闭或切换')
              if(result.unchanged)return {success:true}
              const raw=result.text, text=raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
              if(state.composing) {
                flushStash()
                clearTimeout(timer)
                set({nativeConflict:true,status:'本地手稿与磁盘修改冲突，已暂停保存，请另存本地手稿后重开原文件',error:true})
                throw Error('文件操作期间正文发生变化，已保留本地草稿，请核对磁盘文件')
              }
              if(state.text!==operation.text) {
                if(operation.reading && text===operation.text) {
                  set({dirty:true,version:result.version,bom:raw.startsWith('\uFEFF')?'\uFEFF':'',
                    eol:raw.includes('\r\n')?'\r\n':'\n',status:'读取期间有新输入，等待保存'})
                  flushStash();clearTimeout(timer);timer=setTimeout(save,600)
                  return {success:true}
                }
                flushStash();clearTimeout(timer)
                set({nativeConflict:true,status:'本地手稿与磁盘修改冲突，已暂停保存，请另存本地手稿后重开原文件',error:true})
                throw Error('文件操作期间正文发生变化，已保留本地草稿，请核对磁盘文件')
              }
              if(text!==state.text && !operation.reading && ((args.failed && !args.committed) || (args.version && args.version!==result.version)))throw Error('文件已在外部变化，请核对后再操作')
              if(text!==state.text) {
                if(operation.reading){
                  invalidate()
                  const nextRaw=raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
                  set({text:nextRaw,dirty:false,version:result.version,bom:raw.startsWith('\uFEFF')?'\uFEFF':'',
                    eol:raw.includes('\r\n')?'\r\n':'\n',status:'已同步',mark:null,selected:false,canUndo:false,canRedo:false})
                  clearStash(activeDraft);activeDraft=null
                  return {success:true}
                }
                let start=0,b=state.text.length,c=text.length
                while(start<b && start<c && state.text[start]===text[start])start++
                while(b>start && c>start && state.text[b-1]===text[c-1]){b--;c--}
                history.splice(cursor,Infinity,{native:true,start,before:state.text.slice(start,b),after:text.slice(start,c)})
                if(history.length>20)history.shift()
                cursor=history.length
                change(text,range(start,c))
                clearTimeout(timer)
              }
              set({dirty:false,version:result.version,bom:raw.startsWith('\uFEFF')?'\uFEFF':'',
                eol:raw.includes('\r\n')?'\r\n':'\n',status:args.failed?'文件操作失败，已核对当前文件':'已同步'})
              clearStash(activeDraft);activeDraft=null
              if(text!==operation.text && view?.visible())requestAnimationFrame(()=>{
                if(epoch===operation.epoch && state.text===text && state.mark && view?.visible())view.reveal(state)
              })
              return {success:true}
            } catch(e) {
              clearTimeout(timer)
              flushStash()
              set({nativeConflict:true,status:e.message,error:true})
              throw e
            } finally {
              native=null;set({busy:false,nativeInput:false})
              if(state.dirty && !state.nativeConflict){clearTimeout(timer);timer=setTimeout(save,600)}
            }
          }
          check()
          if(args.occurrence!==undefined && (!Number.isSafeInteger(args.occurrence)||args.occurrence<1))throw Error('出现位置须从 1 开始')
          if(action==='find' && !args.query) throw Error('请提供查找原文')
          const metadata=action==='state'||action==='read'||action==='find'||action==='longText'
          if(!metadata){await ready(); check()}
          if(action==='close') {
            if(path && path!==state.path)throw Error('目标文稿已切换')
            if(!await save() || state.dirty)throw Error(state.status||'未能保存，已保留视图')
            check()
            if(!hide)throw Error('当前宿主无法关闭写作视图')
            await hide()
            try {sessionStorage.setItem('writing-hidden:'+sessionId,'1')} catch {}
            return {...result(),success:true,closed:true}
          }
          if(action==='open' || action==='create') {
            if(!path || (action==='create'?typeof args.text!=='string':args.text!==undefined)) throw Error('请核对路径和正文')
            if(action==='open' && path===state.path) {if(!state.dirty && !saving && await refresh()===false) throw Error(state.status)}
            else if(!await open(action==='open'?'read':'create',path,args.text,false)) throw Error(state.status)
          } else {
            if(path && path!==state.path) throw Error('请先打开目标文件')
            if(action==='state') return {...result(),success:true,paragraphs:paragraphs().length,visibleParagraphs:view?.paragraphs(),...describe(focus),documentTarget:full}
            if(!state.path) throw Error('未打开文稿')
            if((action==='read'||action==='longText') && args.offset!==undefined && (!Number.isSafeInteger(args.offset)||args.offset<0)) throw Error('无效偏移')
            if(action==='read'||action==='longText') {
              const r=args.paragraph!==undefined||args.target||args.query?locate(args):{start:0,end:state.text.length,target:full}
              const from=r.start+Math.max(0,args.offset||0),end=safeEnd(Math.min(r.end,from+3000))
              if(splitsPair(from))throw Error('偏移位于字符中间')
              if(r.target!==full) focus=r
              return {...result(),success:true,target:r.target,text:state.text.slice(from,end),next:end<r.end?end-r.start:null}
            }
            if(action==='find'||action==='reveal') {
              focus=locate(args)
              if(action==='find') return {...result(),success:true,...describe(focus)}
              set({mark:focus})
            } else if(['replace','undo','redo'].includes(action)) await applyEdit(action,args)
            else throw Error('未知操作')
          }
          check()
          if(show) {
            try {sessionStorage.removeItem('writing-hidden:'+sessionId)} catch {}
            await show()
            for(let i=0;i<100;i++) {
              check()
              if(view?.visible() && view.reveal(state))break
              if(i===99)throw Error('未确认展示，请用 open 查看原文件，勿重复写入')
              await new Promise(resolve=>setTimeout(resolve,40))
            }
          }
          return {...result(),success:true,documentTarget:full,...describe(focus)}
        } catch(e) {return {...result(),success:false,error:e.message}}
      }
      async function refresh() {
        const previous=state
        if(previous.busy || previous.dirty || previous.composing || saving || !previous.path) return
        try {
          const result=await call('read',{path:previous.path})
          if(state!==previous || (result.version===previous.version && !previous.nativeConflict)) return
          set({nativeConflict:false})
          invalidate()
          set({text:result.text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'),version:result.version,
            bom:result.text.startsWith('\uFEFF')?'\uFEFF':'',eol:result.text.includes('\r\n')?'\r\n':'\n',
            status:'已同步',canUndo:false,canRedo:false,mark:null,selected:false})
        } catch {if(state===previous)set({status:'未能同步，已保留当前内容',error:true});return false}
        return true
      }
      async function restore() {
        if(state.path || state.busy) return
        let path
        try {if(sessionStorage.getItem('writing-hidden:'+sessionId))return;path=sessionStorage.getItem('writing:'+sessionId)} catch {}
        if(!path) {
          try {path=(await call('last')).path}
          catch {if(!state.path&&!state.busy)set({status:'未能读取上次文稿，请手动打开',error:true});return false}
        }
        if(path && !state.path && !state.busy) return open('read',path,'',false)
      }
      async function close(reopen) {
        const closing=++epoch, path=state.path, composing=state.composing
        focus=null
        flushStash()
        set({mark:null,selected:false})
        // The host commits tab removal synchronously. Restore only this close's draft.
        if(composing) {
          clearTimeout(timer)
          await Promise.resolve()
        }
        else await save()
        if(epoch!==closing || state.path!==path) return
        if(composing || state.dirty || state.nativeConflict || state.composing) {
          try {sessionStorage.removeItem('writing-hidden:'+sessionId)} catch {}
          if(composing) set({status:'输入法尚未完成，请核对正文后再关闭',error:true})
          if(reopen) {
            try {await reopen()}
            catch {set({status:'未能重新展开，请打开写作检查草稿',error:true})}
          }
          return
        }
        try {sessionStorage.setItem('writing-hidden:'+sessionId,'1')} catch {}
      }
      function bind(v) {
        // An unmounted input may never receive compositionend. The replacement starts idle.
        if(v && !view && state.composing) set({composing:false})
        view=v
      }
      const model={restore,refresh,recoverStash,discardStash,flushStash,close,call,run,quote,open,save,
        manual,select,set,bind,epoch:()=>epoch,
        history:action=>run({action},()=>{}),
        snapshot:()=>state,subscribe:fn=>{listeners.add(fn);return ()=>listeners.delete(fn)}}
      editors.set(sessionId,model)
      return model
    }
    const icon=({size=22,className})=>h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round',className,'aria-hidden':true},h('path',{d:'M12 19h7 M16.5 3.5l4 4L9 19l-5 1 1-5z M14.5 5.5l4 4'}))
    const row={display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}
    // Match Harness message-quotes. Its action component is private to chat slots.
    // Quote insertion and rendering still use the host inputActions.insertQuote API.
    function QuoteAction({anchor,disabled,onClick}) {
      return h('div',{ref:anchor,className:'ka-writing-quote',style:{position:'absolute',zIndex:2,visibility:'hidden'}},
        h('button',{type:'button',className:'ka-writing-quote-action',disabled,'aria-label':'引用文本',onPointerDown:e=>e.preventDefault(),onClick},'引用文本'))
    }
    function Toolbar({m,s}) {
      const locked=s.busy||s.composing
      function item(label,icon,onClick,disabled,hint=label) {
        return h('button',{type:'button',title:hint,'aria-label':label,disabled,onClick,
          onMouseDown:e=>e.preventDefault(),
          style:{height:32,display:'inline-flex',gap:6,padding:'0 8px',alignItems:'center',
            cursor:disabled?'default':'pointer',border:0,borderRadius:9,font:'inherit',color:'inherit',
            opacity:disabled?.36:1,background:'transparent'},
          onMouseEnter:e=>{if(!disabled)e.currentTarget.style.background='var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16))'},
          onMouseLeave:e=>{e.currentTarget.style.background='transparent'}},
          h('svg',{width:16,height:16,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
            strokeWidth:1.8,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:icon})),
          h('span',{className:'ka-writing-label'},label))
      }
      return h('div',{role:'toolbar','aria-label':'文稿操作',style:{display:'flex',alignItems:'center',
        justifyContent:'space-between',borderBottom:'1px solid var(--dsw-alias-border-l1,#8884)',paddingBottom:7,
        fontSize:13,containerType:'inline-size',containerName:'writingbar'}},
        h('style',null,`
          .ka-writing-label{white-space:nowrap}
          @container writingbar (max-width: 480px){.ka-writing-label{display:none}}
          .ka-writing-paper::selection{color:inherit;background:var(--dsw-alias-bg-document-selection,Highlight)}
          .ka-writing-quote{
            corner-shape:round;background:var(--dsw-alias-button-floating-fill);
            --dsw-elevation-stroke-color:var(--dsw-alias-border-l3);
            box-shadow:var(--dsw-elevation-panel);border:0;border-radius:999px;
            align-items:center;display:inline-flex;overflow:hidden;
          }
          .ka-writing-quote button{
            color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-13);
            white-space:nowrap;cursor:pointer;background:transparent;border:0;
            border-radius:0;padding:5px 10px;
          }
          .ka-writing-quote button:focus-visible{background:var(--dsw-alias-button-floating-hover)}
          @media (hover:hover){.ka-writing-quote button:hover:not(:disabled){background:var(--dsw-alias-button-floating-hover)}}
          .ka-writing-quote button:disabled{opacity:.6;cursor:default}
        `),
        h('div',{style:{display:'flex'}},
          item('撤销 AI 修改','M9 5 3 11l6 6 M3 11h12a6 6 0 0 1 6 6v2',()=>m.history('undo'),locked||!s.canUndo),
          item('重做 AI 修改','M15 5l6 6-6 6 M21 11H9a6 6 0 0 0-6 6v2',()=>m.history('redo'),locked||!s.canRedo)),
        /\.md$/i.test(s.path)&&item(s.source?'排版':'源码','M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 4l-4 16',()=>m.set({source:!s.source}),locked,s.source?'显示排版':'查看 Markdown 源码'),
        h('div',{style:{display:'flex'}},
          item('保存','M5 3h12l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2 M8 3v6h8V3 M7 21v-8h10v8',m.save,locked||!s.dirty,'保存 (Ctrl / ⌘ + S)'),
          item('另存副本','M8 8h13v13H8z M16 5V3H3v13h2 M11 14.5h7 M14.5 11v7',
            ()=>m.open('copy',s.path.replace(/(\.[^.]+)$/, '-'+Date.now()+'$1')),locked||s.saving,'另存并打开副本')))
    }
    function MarkdownBody({m,s,inputActions}) {
      const parent=useRef(null),api=useRef(null),tip=useRef(null),frame=useRef(0)
      function place(){
        cancelAnimationFrame(frame.current)
        frame.current=requestAnimationFrame(()=>{
          const btn=tip.current,el=parent.current
          if(!btn||!el||!api.current) return
          const pos=api.current.position(),box=el.getBoundingClientRect()
          if(!pos||pos.y<box.top||pos.y>box.bottom){btn.style.visibility='hidden';return}
          const x=pos.x-box.left,y=pos.y-box.top,w=btn.offsetWidth,height=btn.offsetHeight
          const above=y-21-height,below=y+21
          btn.style.left=Math.max(4,Math.min(x-w/2,el.clientWidth-w-4))+'px'
          btn.style.top=Math.max(4,Math.min((pos.back?above>=4:below+height>box.height-4)?above:below,box.height-height-4))+'px'
          btn.style.visibility='visible'
        })
      }
      useLayoutEffect(()=>{
        const mounted=WritingMarkdown.mount(parent.current,m,place)
        api.current=mounted
        m.bind(mounted)
        return ()=>{cancelAnimationFrame(frame.current);m.bind(null);api.current=null;mounted.destroy()}
      },[m])
      useLayoutEffect(()=>{api.current.sync(s);place()},[s.text,s.source,s.busy,s.mark,s.selected])
      return h('div',{style:{flex:1,minHeight:0,position:'relative'},onScrollCapture:place},
        h('div',{ref:parent,style:{height:'100%'}}),
        s.selected&&h(QuoteAction,{anchor:tip,disabled:s.busy||s.composing,
          onClick:()=>api.current.quote(inputActions)}))
    }
    function DraftList({model,busy}) {
      const [paths,setPaths]=useState(null)
      useEffect(()=>{
        let active=true
        model.call('list').then(result=>{
          if(active) setPaths(result.paths)
        },()=>{if(active) setPaths(false)})
        return ()=>{active=false}
      },[model])
      if(paths===null) return h('p',{role:'status'},'正在查找文稿…')
      if(!paths) return h('p',{role:'alert'},'无法列出文稿，请检查工作区和读取权限。')
      if(!paths.length) return null
      return h('section',{className:'kw-drafts'},
        h('h3',null,'工作区文稿'),
        h('div',null,paths.map(path=>{
          const split=path.lastIndexOf('/')+1
          return h('button',{key:path,type:'button',title:path,disabled:busy,
            onClick:()=>void model.open('read',path)},
            h('span',null,path.slice(split)),split>0&&h('small',null,path.slice(0,split)))
        })))
    }
    function Body({sessionId,inputActions}) {
      const m=editor(sessionId)
      const s=useSyncExternalStore(m.subscribe,m.snapshot)
      const [initialPath,setInitialPath]=useState('')
      const markdown=/\.md$/i.test(s.path)
      const area=useRef(null),mirror=useRef(null),mark=useRef(null)
      const bubble=useRef(null),selectionEdge=useRef(null),release=useRef(null)
      function align(){
        const el=area.current,copy=mirror.current
        if(!el||!copy) return
        copy.style.width=el.clientWidth+'px'
        copy.style.transform='translateY(-'+el.scrollTop+'px)'
        const tip=bubble.current,edge=selectionEdge.current
        if(!tip||!edge) return
        // Follow the active end even for reverse drags or keyboard selections.
        const box=el.getBoundingClientRect(),rect=edge.getBoundingClientRect()
        const back=el.selectionDirection==='backward'
        const point=release.current
        const x=point?point.x:(back?rect.left:rect.right)-box.left
        const y=point?point.y-el.scrollTop:(rect.top+rect.bottom)/2-box.top
        const w=tip.offsetWidth,h=tip.offsetHeight
        const below=y+21,above=y-21-h
        const preferAbove=back?above>=4:below+h>box.height-4
        tip.style.left=Math.max(4,Math.min(x-w/2,el.clientWidth-w-4))+'px'
        tip.style.top=Math.max(4,Math.min(preferAbove?above:below,box.height-h-4))+'px'
        tip.style.visibility=y>=0 && y<=box.height?'visible':'hidden'
      }
      useLayoutEffect(()=>{
        if(markdown) return
        const visible=()=>!!area.current?.getClientRects().length && area.current.clientHeight>0 &&
          area.current.checkVisibility?.({visibilityProperty:true})!==false
        m.bind({visible,paragraphs(){
          if(!visible()) return
          // Measure wrapped text only when the model explicitly requests view state.
          const el=area.current, copy=mirror.current
          const page=copy.cloneNode(false)
          page.style.transform='none'
          page.textContent=el.value
          copy.parentNode.append(page)
          try {
            const rect=page.getBoundingClientRect(),range=document.createRange()
            const lines=[...el.value.matchAll(/[^\n]+/gu)].filter(m=>m[0].trim())
            function boundary(bottom) {
              let lo=0,hi=lines.length
              while(lo<hi){
                const mid=(lo+hi)>>1,line=lines[mid]
                range.setStart(page.firstChild,line.index)
                range.setEnd(page.firstChild,line.index+line[0].length)
                const r=range.getBoundingClientRect()
                if((bottom?r.top:r.bottom)-rect.top<el.scrollTop+(bottom?el.clientHeight:0)) lo=mid+1
                else hi=mid
              }
              return lo
            }
            const first=boundary(false)+1,last=boundary(true)
            return first<=last?[first,last]:[]
          } finally {page.remove()}
        },reveal(state){
          const el=area.current
          if(!visible() || el.value!==state.text) return false
          if(!state.mark) return true
          if(!mark.current) return false
          align()
          const top=mark.current.offsetTop
          el.scrollTop=Math.max(0,top-el.clientHeight/3)
          align()
          return top>=el.scrollTop-1 && top<el.scrollTop+el.clientHeight
        }})
        return ()=>m.bind(null)
      },[m,markdown])
      useLayoutEffect(()=>{
        if(!area.current) return
        align()
        const ro=new ResizeObserver(align)
        ro.observe(area.current)
        return ()=>ro.disconnect()
      },[s.path,s.mark,s.selected])
      useEffect(()=>{void m.restore();return ()=>{void m.save()}},[m])
      const busy=s.busy||s.composing||s.dirty
      const paper={width:'100%',boxSizing:'border-box',border:0,padding:'8px 4px',margin:0,fontFamily:'inherit',
        fontSize:16,lineHeight:'30px',letterSpacing:'normal',whiteSpace:'pre-wrap',overflowWrap:'anywhere',tabSize:4}
      const r=s.mark
      const edge=s.selected && (area.current?.selectionDirection==='backward'?s.selected.start:s.selected.end-1)
      return h('section',{className:'kw-pane','aria-label':'写作工作区'},
        h('style',null,`
          /* The quote action follows Harness message-quotes, not the pane's rounded buttons. */
          .kw-pane button:not(.dd-swatch):not(.ka-writing-quote-action){font:inherit;border-radius:9px;cursor:pointer;color:inherit;border:0;background:transparent}
          .kw-pane button:not(.dd-swatch):not(.ka-writing-quote-action):enabled:hover{background:var(--dsw-alias-interactive-bg-hover)}
          .kw-pane button:not(.ka-writing-quote-action):disabled{cursor:default;opacity:.5}
          .kw-pane :is(button,input):not(.ka-writing-quote-action):focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:-2px}
.kw-pane .kw-start input{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;padding:8px 12px;width:100%;height:40px}
.kw-pane :is(.kw-primary):not(.dd-swatch){background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);padding:0 16px;min-height:36px;font-weight:500}
.kw-pane :is(.kw-primary):not(.dd-swatch):hover:enabled{background:var(--dsw-alias-button-primary-hover)}
.kw-start>p{color:var(--dsw-alias-label-secondary)}.kw-pane input[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}.kw-pane footer button{border:1px solid var(--dsw-alias-border-l2);min-height:32px;margin:4px}.kw-start{text-align:center;margin:auto;width:min(100%,340px);font-size:14px;line-height:1.55}
.kw-start>svg{display:block;margin:auto;color:var(--dsw-alias-label-secondary);width:34px;height:34px}
.kw-start h2{margin:14px 0 6px;font-size:20px;font-weight:600}

.kw-pane{display:flex;flex-direction:column;height:100%;padding:10px 16px;gap:8px;box-sizing:border-box;overflow:auto;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base)}
.kw-pane footer{overflow-wrap:anywhere}.kw-pane footer button{padding:5px 10px}
.kw-start label{display:block;text-align:left;font-size:13px;font-weight:500}
.kw-drafts{text-align:left;margin-bottom:18px}
.kw-drafts h3{margin:0 0 6px;font-size:13px;font-weight:500}
.kw-drafts>div{max-height:180px;overflow:auto}
.kw-drafts button{display:flex;width:100%;min-height:36px;padding:6px 10px;align-items:center;justify-content:space-between;gap:12px}
.kw-drafts :is(span,small){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kw-drafts small{max-width:45%;color:var(--dsw-alias-label-secondary);font-size:12px}
.kw-start input{margin-top:7px;font-size:14px}.kw-start input::placeholder{color:var(--dsw-alias-label-tertiary)}
.kw-actions{display:flex;gap:10px;margin-top:14px;flex-wrap:wrap}
.kw-pane .kw-actions button{flex:1 1 104px;min-height:38px;border:1px solid var(--dsw-alias-border-l2)}
`),
        s.path&&h(Toolbar,{m,s}),
        markdown?h(MarkdownBody,{key:s.path,m,s,inputActions}):s.path?h('div',{style:{flex:1,minHeight:0,position:'relative',overflow:'hidden'}},
          h('div',{ref:mirror,'aria-hidden':true,style:{...paper,position:'absolute',pointerEvents:'none',color:'transparent'}},
            r&&s.text.slice(0,r.start),r&&h('mark',{ref:mark,style:{background:'light-dark(rgba(232,175,30,.30),rgba(246,193,64,.24))',color:'transparent',borderRadius:3}},
              s.text.slice(r.start,r.end)||'\u200b'),r&&s.text.slice(r.end),
            s.selected&&s.text.slice(0,edge),
            s.selected&&h('span',{ref:selectionEdge},s.text.slice(edge,edge+1)),
            s.selected&&s.text.slice(edge+1)),
          h('textarea',{key:s.path,ref:area,className:'ka-writing-paper','aria-label':'写作正文',value:s.text,readOnly:!!s.busy&&!s.nativeInput,onScroll:align,
            onChange:e=>m.manual(e.target.value),
            onPointerDown:()=>{release.current=null},
            onPointerUp:e=>{
              const el=e.currentTarget,rect=el.getBoundingClientRect()
              if(el.selectionStart===el.selectionEnd) return
              release.current={x:e.clientX-rect.left,y:e.clientY-rect.top+el.scrollTop}
              align()
            },
            onBlur:e=>{if(!bubble.current?.contains(e.relatedTarget))m.set({selected:false})},
            onSelect:e=>m.select(e.target.selectionStart,e.target.selectionEnd),
            onCompositionStart:()=>m.set({composing:true}),onCompositionEnd:()=>{m.set({composing:false});void m.save()},
            onKeyDown:e=>{
              release.current=null
              if(e.key==='Escape' && s.selected){e.stopPropagation();m.set({selected:false});return}
              if(e.nativeEvent.isComposing || !(e.ctrlKey||e.metaKey)) return
              if(e.key==='s'){e.preventDefault();void m.save()}
              if(e.key.toLowerCase()==='z'&&!busy&&!s.manualLast){
                const redo=e.shiftKey
                if(redo?s.canRedo:s.canUndo){e.preventDefault();void m.history(redo?'redo':'undo')}
              }
            },
            placeholder:'从这里开始写…',style:{...paper,position:'relative',height:'100%',resize:'none',
              background:'transparent',color:'inherit',outline:'none'}}),
          s.selected&&h(QuoteAction,{anchor:bubble,disabled:s.busy||s.composing,
            onClick:()=>m.quote(area.current,inputActions)})):
          h('div',{className:'kw-start'},
            h(icon,{size:34}),h('h2',null,'开始写作'),
            h('p',null,'告诉 AI 你想写什么。'),
            h(DraftList,{key:sessionId,model:m,busy:s.busy}),
            h('label',null,'工作区路径',h('input',{value:initialPath,onChange:e=>setInitialPath(e.target.value),placeholder:'例如 初稿.md','aria-label':'文稿路径','aria-invalid':!!s.error,'aria-describedby':s.error?'kw-error-'+sessionId:undefined})),
            s.error&&h('p',{id:'kw-error-'+sessionId,role:'alert',style:{color:'var(--dsw-alias-state-error-primary)',textAlign:'left',fontSize:13}},s.status),
            h('div',{className:'kw-actions'},
              h('button',{type:'button',disabled:s.busy||!initialPath.trim(),onClick:()=>void m.open('read',initialPath.trim())},'打开文稿'),
              h('button',{type:'button',className:'kw-primary',disabled:s.busy||!initialPath.trim(),onClick:()=>void m.open('create',initialPath.trim())},'新建文稿'))),
        h('footer',{style:{...row,fontSize:12,color:'var(--dsw-alias-label-secondary,inherit)',justifyContent:'space-between'}},
          h('span',{id:s.path?'kw-error-'+sessionId:undefined,role:s.error&&s.path?'alert':'status',style:s.error?{color:'var(--dsw-alias-state-error-primary)'}:undefined},!s.path&&s.error?'':s.status,s.stashUnavailable?' · 本地暂存不可用':'',s.recoveryConflict&&h('span',null,
            h('select',{'aria-label':'选择暂存',style:{maxWidth:'100%',color:'inherit',background:'inherit'},
              value:s.recoveryConflict.key,onChange:e=>m.set({recoveryConflict:s.drafts.find(d=>d.key===e.target.value)})},
              s.drafts.map((d,i)=>h('option',{key:d.key,value:d.key},(i+1)+' · '+new Date(d.updatedAt).toLocaleString()+' · '+(Array.from(d.text.slice(0,36)).slice(0,16).join('')||'空稿')))),
            ' ',h('button',{type:'button',onClick:()=>m.recoverStash(true)},'另存暂存'),
            ' ',h('button',{type:'button',onClick:()=>m.recoverStash(false)},'恢复暂存'),
            ' ',h('button',{type:'button',onClick:()=>m.discardStash()},'丢弃'))),
          s.path&&h('span',null,Array.from(s.text.replace(/\s/g,'')).length+' 字')))
    }
    return {inject:['slots','sidebarRightTabs','sidebarRight'],apply(ctx) {
      const key='dsh-writing',kind='writing'
      const show=sid=>ctx.sidebarRight.openTabIn(sid,kind)

      ctx.effect(()=>ctx.sidebarRightTabs.register({id:key,kind,title:()=> '写作',keepMounted:true,
        guide:[{id:'writing',order:40,title:()=> '写作',description:()=> '打开写作编辑器，继续当前文稿',icon}]}))
      ctx.effect(()=>ctx.sidebarRight.registerCloseHandler(kind,sid=>{void editors.get(sid)?.close(()=>show(sid))}))
      function slot(name,attrs,component) {
        ctx.effect(()=>ctx.slots.inject(name,()=>ctx.slots.register({name,...attrs},component)))
      }
      slot('sidebar.right.pane.tab',{key},Body)
      slot('sidebar.right.pane.tab.title',{key},({sessionId})=>{
        const m=editor(sessionId)
        const {path}=useSyncExternalStore(m.subscribe,m.snapshot)
        return h('span',null,path.split(/[\\/]/).pop()||'写作')
      })
      function Entry({sessionId,useSessionStatus}) {
        useEffect(()=>{
          const m=editor(sessionId)
          void m.restore().then(ok=>{if(ok) show(sessionId)})
        },[sessionId])
        const running=useSessionStatus(status=>status.get(sessionId)?.running)
        const turnEpoch=useRef(null)
        useEffect(()=>{
          turnEpoch.current=running?editor(sessionId).epoch():null
          if(!running) void editors.get(sessionId)?.refresh()
        },[sessionId,running])
        // A resumed session can have a live tool call before status catches up.
        useEffect(()=>{
          const m=editor(sessionId)
          let stopped=false,timer
          async function poll() {
            try {
              const expected=turnEpoch.current??m.epoch()
                const {id,args}=await m.call('poll')
                if(id && !stopped && (await m.call('claim',{id})).claimed) {
                const result=stopped?{success:false,error:'当前会话已切换'}:await m.run(args,()=>show(sessionId),expected,async()=>{
                  if(stopped)throw Error('当前会话已切换')
                  for(const tab of ctx.sidebarRight.tabsIn(sessionId).filter(t=>t.kind===kind)) {
                    if(stopped)throw Error('当前会话已切换')
                    await ctx.sidebarRight.closeIn(sessionId,tab.id)
                  }
                  if(ctx.sidebarRight.tabsIn(sessionId).some(t=>t.kind===kind))throw Error('写作视图尚未关闭')
                })
                // Only an acknowledged editor close may advance this turn's view.
                if(result.closed && result.success && turnEpoch.current===expected && m.epoch()===expected+1)
                  turnEpoch.current=m.epoch()
                try {await m.call('ack',{id,result})}
                catch(e){m.set({status:'未能确认操作结果，请核对当前文稿',error:true});throw e}
              }
            } catch(e) {console.warn('[dsh-writing] 编辑器通信失败',e.name)} finally {if(!stopped) timer=setTimeout(poll,850)}
          }
          timer=setTimeout(poll,500)
          return ()=>{stopped=true;clearTimeout(timer)}
        },[sessionId])
        return null
      }
      slot('conversation.session.header.actions',{id:key},Entry)
      slot('conversation.hero.options',{id:key},Entry)
      slot('sidebar.right.tab.document.actions',{id:key},({sessionId,absolutePath})=>
        /\.(md|txt)$/i.test(absolutePath)?button('编辑',()=>{const m=editor(sessionId);m.close();show(sessionId);void m.open('read',absolutePath)}):null)
      const warn=e=>{
        if([...editors.values()].some(m=>m.snapshot().dirty)){e.preventDefault();e.returnValue=''}
      }
      window.addEventListener('beforeunload',warn)
      const flush=()=>editors.forEach(m=>m.flushStash())
      window.addEventListener('pagehide',flush)
      ctx.on('dispose',()=>{
        flush()
        window.removeEventListener('pagehide',flush)
        window.removeEventListener('beforeunload',warn)
      })
    }}
  }
})
