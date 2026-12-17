import {parser,GFM} from '@lezer/markdown'

const markdown=parser.configure(GFM)
const styles={StrongEmphasis:'strong',Emphasis:'em',Strikethrough:'strike',InlineCode:'inline',Link:'link',Image:'link'}
export function layout(text) {
  const hidden=[],marks=[],lines=[],pairs=[]
  function hide(from,to,label='') {if(from<to) hidden.push({from,to,label})}
  function line(pos,style) {lines.push({pos:text.lastIndexOf('\n',pos-1)+1,style})}
  function spaces(end){return end+(text[end]===' '?1:0)}
  markdown.parse(text).iterate({enter(ref){
    const {name,from,to}=ref
    if(styles[name]) {
      const node=ref.node, first=node.firstChild
      let last=node.lastChild
      if(name==='Link'||name==='Image') {
        last=first?.nextSibling
        while(last && last.name!=='LinkMark') last=last.nextSibling
      }
      if(!first||!last||first.to>=last.from) return
      const a=first.to,b=last.from
      hide(from,a);hide(b,to)
      pairs.push({from,a,b,to})
      marks.push({from:a,to:b,style:styles[name]})
    } else if(/^(ATX|Setext)Heading/.test(name)) {
      line(from,'h'+name.at(-1))
    } else if(name==='HeaderMark'||name==='QuoteMark') {
      hide(from,spaces(to))
      if(name==='QuoteMark') line(from,'quote')
    } else if(name==='ListMark') {
      if(to-from===1) hide(from,to,'•')
      line(from,'list')
    } else if(name==='TaskMarker') hide(from,to,text[from+1]===' '?'☐':'☑')
    else if(name==='HorizontalRule') hide(from,to,'─'.repeat(7))
    else if(name==='FencedCode'||name==='CodeBlock') {
      for(let p=from;p<to;){
        line(p,'code')
        const next=text.indexOf('\n',p)
        if(next<0) break
        p=next+1
      }
    } else if(name==='CodeMark' && ref.node.parent.name==='FencedCode') hide(from,to)
    else if(name==='CodeInfo') marks.push({from,to,style:'language'})
    else if(name==='TableHeader'||name==='TableRow') line(from,name==='TableHeader'?'head':'cell')
    else if(name==='TableDelimiter') hide(from,to,to-from===1?'│':'')
    else if(name==='Escape') hide(from,from+1)
  }})
  hidden.sort((x,y)=>x.from-y.from)
  return {hidden,marks,lines,pairs}
}

export function visibleText(text,start,end,parsed) {
  let out='',pos=start
  for(const {from,to,label} of parsed.hidden) {
    if(to<=pos) continue
    if(from>=end) break
    out+=text.slice(pos,Math.max(pos,from))+label
    pos=to
  }
  return out+text.slice(pos,end)
}

// A selection crossing one side of an inline style must leave the other side balanced.
// Keep a fully enclosed selection inside its style, including link destinations.
export function replacement(text,parsed,start,end,value) {
  if(start===end) return {start,end,value}
  let left='',right=''
  // A mouse or keyboard selection can land on either side of a hidden delimiter.
  for(const {from,a,b,to} of parsed.pairs) {
    if(start>=from && start<=a && end>a && end<=to) start=a
    if(end<=to && end>=b && start<b && start>=a) end=b
  }
  for(const {from,a,b,to} of [...parsed.pairs].reverse()) {
    if(!value && start===a && end===b){start=from;end=to;continue}
    if(start>=b || end<=a || (start>=a && end<=b)) continue
    if(start>=a && start<b && end>b) {
      if(start===a) start=from
      else left+=text.slice(b,to)
    }
    if(end>a && end<=b && start<a) {
      if(end===b) end=to
      else right=text.slice(from,a)+right
    }
  }
  // Deleting between equal styles joins the two runs. Adjacent **** would be literal.
  if(!value && left===right && /^(?:\*{1,3}|_{1,3}|~~|\x60+)$/.test(left)) return {start,end,value:''}
  return {start,end,value:left+value+right}
}
