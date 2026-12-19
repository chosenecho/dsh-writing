// 发布产物一致性（L0/L1 的离线补充）：核对 npm pack 清单、插件补丁与已提交的 bundle.js。
// 真实部署仍由 testkit 通过 npm pack 产物在隔离宿主中复验。
import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {dirname, join} from 'node:path'

const root = dirname(fileURLToPath(import.meta.url))
const read = path => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n')
const pkg = JSON.parse(read('package.json'))

test('package.json 声明可发布的入口、运行时与文件白名单', () => {
  assert.equal(pkg.name, 'dsh-writing')
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.license, 'MIT')
  assert.ok(pkg.engines?.node && pkg.engines?.dsh)
  assert.equal(pkg.exports['.'], './index.mjs')
  assert.equal(pkg.exports['./client'], './bundle.js')
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.client?.platform, 'web')

  const shipped = new Set(pkg.files)
  for (const required of [
    'icons/icon.png', 'index.mjs', 'native.mjs', 'files.mjs', 'client.js', 'bundle.js',
    'cordis.patch.yml', 'markdown/build.mjs', 'markdown/editor.mjs', 'markdown/layout.mjs',
    'markdown/package.json', 'markdown/package-lock.json', 'README.md', 'LICENSE', 'THIRD-PARTY-NOTICES.md',
  ]) assert.ok(shipped.has(required), required)
  for (const file of pkg.files) assert.ok(existsSync(join(root, file)), '白名单文件不存在: ' + file)
  assert.ok(!pkg.files.some(file => file.startsWith('tests/') || /\.test\.mjs$/.test(file) || file.includes('node_modules')))
})

test('服务端入口引用的本地模块都在发布白名单内，补丁指向本插件', () => {
  const shipped = new Set(pkg.files)
  const seen = new Set()
  const visit = file => {
    if (seen.has(file)) return
    seen.add(file)
    assert.ok(shipped.has(file), '运行时模块未列入发布文件: ' + file)
    const source = read(file)
    for (const [, specifier] of source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue
      const target = join(dirname(file), specifier).replaceAll('\\', '/')
      visit(target)
    }
  }
  visit('index.mjs')
  assert.ok(seen.has('index.mjs') && seen.has('native.mjs') && seen.has('files.mjs'))

  const patch = read('cordis.patch.yml')
  assert.match(patch, /id:\s*ka-writing/)
  assert.match(patch, new RegExp('name:\\s*' + pkg.name + '\\b'))
})

test('bundle.js 内嵌的 client.js 与源码一致，编辑器构建留有第三方许可声明', () => {
  const client = read('client.js')
  const bundle = read('bundle.js')
  assert.ok(bundle.startsWith('/*!\n'), 'bundle 应保留许可声明头')
  const marker = 'factory(require) {'
  const at = client.indexOf(marker)
  assert.ok(at > 0)
  const tail = client.slice(at + marker.length)
  assert.ok(bundle.endsWith(tail), 'bundle.js 与 client.js 不一致：请重新运行构建并提交产物')
  assert.ok(bundle.length > client.length + 100000, 'bundle 应内嵌构建后的 Markdown 编辑器')
  assert.ok(!bundle.includes('require("@codemirror")'), '编辑器已打包，不应在运行时按模块名加载 CodeMirror')
  for (const name of ['@codemirror/view', '@codemirror/state', '@codemirror/commands', '@lezer/markdown', '@marijn/find-cluster-break'])
    assert.ok(bundle.includes(name), '缺少许可声明: ' + name)
  assert.match(bundle.slice(0, bundle.indexOf('\n*/')), /MIT License/)
  const notices = read('THIRD-PARTY-NOTICES.md')
  assert.match(notices, /CodeMirror|Lezer|MIT/i)
})

test('测试、文档与本地配置不进入 npm pack 白名单，发布只依赖运行所需文件', () => {
  for (const file of ['tests/scenarios', 'tests/helpers', 'docs', 'client.test.mjs', 'index.test.mjs', 'RELEASING.md']) {
    assert.ok(!pkg.files.includes(file), file)
  }
  assert.deepEqual([...pkg.files].sort(), [
    'LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.md', 'bundle.js', 'client.js', 'cordis.patch.yml',
    'files.mjs', 'icons/icon.png', 'index.mjs', 'markdown/build.mjs', 'markdown/editor.mjs',
    'markdown/layout.mjs', 'markdown/package-lock.json', 'markdown/package.json', 'native.mjs',
  ].sort())
})
