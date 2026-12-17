import {build} from 'esbuild'
import {readFile,writeFile} from 'node:fs/promises'
const {outputFiles:[bundle],metafile}=await build({entryPoints:['editor.mjs'],metafile:true,bundle:true,write:false,minify:true,
  legalComments:'inline',format:'iife',globalName:'WritingMarkdown',target:'es2022'})
const src=await readFile('../client.js','utf8')
const roots=new Set(Object.keys(metafile.inputs).map(file=>file.match(/^node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]).filter(Boolean))
const notices=await Promise.all([...roots].map(async root=>root.slice(13)+'\n'+await readFile(root+'/LICENSE','utf8')))
await writeFile('../bundle.js','/*!\n'+notices.join('\n')+'\n*/\n'+src.replace('factory(require) {',()=> 'factory(require) {\n'+bundle.text+'\n'))
