// Decide locally from the current human turn. Never classify generated text or tool output.
export function writingTurn(input, previous=false) {
  const text=input.trim().replace(/^>.*$/gm,'').trim()
  if (/(打开|重开|恢复|展开|显示|返回).*(写作|文稿|编辑器|侧边栏)|(?:写作|文稿|编辑器|侧边栏).*(关掉|关闭|打开|不见|找不到)/.test(text)) return true
  if (previous && /收起|关掉|关闭|先不看|停止写作|退出写作/.test(text)) return true
  if (/^(?:请)?(?:只翻译|改聊天主题|不要写|不用写|换个话题|先不写)/.test(text)) return false
  if (/^>\s/m.test(input) && (previous || /改|润色|重写|续写|这段|这句|删|替换|插入|文稿/.test(text))) return true
  if (/^(?:先)?(?:不写|别写|停止写作|退出写作|换个话题|聊点别的|只翻译|不要写|不用写)/.test(text)) return false
  if (/写得怎么样|我现在写的|这篇怎么样|选中(的|这)|文中|稿里|这篇稿|写下去|给我一张白纸/.test(text)) return true
  if (/(代码|脚本|函数|算法|程序|SQL|Python|JavaScript)/i.test(text) && !/(文章|文稿|稿件|小说|散文)/.test(text)) return false
  // Editing requests may omit a verb, including after a service restart.
  if (/(开头|结尾|标题|正文|段落|这段|那段|这句|那句)/.test(text) &&
      /(一点|一些|更|太|别那么|不要那么|自然|平缓|克制|简短|生动|煽情)/.test(text)) return true
  if (previous && /对比一下|比较一下|自然一点|平缓一点|克制一点/.test(text)) return true
  const domain=/(?:文章|文稿|稿件|稿子|原稿|草稿|初稿|随笔|日记|散文|小说|作文|剧本|故事|诗歌|短文|读后感|演讲稿|文案|书信|正文|段落|章节|开头|结尾|标题|这篇|那篇|上篇|写作|\.md\b|\.txt\b)/i
  if (/(写|起草|续|改|润色|校对|打开|展示|找到|看看|编辑|新建|读一下|定位|删|调整|插入|撤销|重做|恢复|加一|补充|评价|怎么样|给我看|跳到|翻到|讨论|构思|点评|想法)/.test(text) && domain.test(text)) return true
  if (/(帮我|请|想|来|要|试着|打算)?写(一|几|个|两)?(篇|首|封|段话|点东西)|起草一份|改稿|续写|润色|扩写|缩写|改写|写封信|写信给|写诗|写小说|第[一二三四五六七八九十百\d]+段|(?:这|那|上一|下一)段(?:话|文字)|\b(?:write|draft|revise|edit|open|show)\b.*(?:article|essay|draft|paragraph|poem|story|\.md|\.txt)/i.test(text)) return true
  if (/天气|几点了|算一下|帮我算|切换话题|换个话题/.test(text)) return false
  return previous && /写得|写的|那一段|这里|刚才|上面|这段|那段|这句|后面|前面|下一段|这份|那句|^(?:请|帮我|你|再|先|还是|就|把|给我|稍微|继续|在|往|换|用|可以|好[的吧]?|嗯|行|那|随便|直接|试着|我想|想|，|、|\s)*(?:写|改|加|删|插入|替换|撤销|撤回|重做|恢复|接着|继续|保留|展开|显示|打开|读|看|找|定位|标出|短一点|长一点|自然点|克制点|原来|undo|redo)|^(?:继续|好|可以|行|嗯)[。！!]?$/i.test(text)
}

export function disclose(ctx,tool) {
  const enabled=new WeakMap()
  // ToolStep.capture runs immediately after inbox.claim and BEFORE user/message is logged.
  ctx.on('agent/inbox/claimed',({agent,message})=>{
    const session=agent.session
    if(message.source?.kind!=='user') return
    const text=message.content.filter(b=>b.type==='text').map(b=>b.text).join('\n')
    enabled.set(session,writingTurn(text,enabled.get(session)))
  })
  const active=scope=>enabled.get(scope?.session)===true
  ctx.tools.include({
    getAll:scope=>active(scope)?[tool]:[],
    get:(name,scope)=>name===tool.name && active(scope)?tool:undefined
  })
}
