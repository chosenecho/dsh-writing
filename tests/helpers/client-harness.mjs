// L1 test harness for the shipped browser client (client.js) only.
// It loads the real source in a vm context with an in-memory workspace, browser
// storage and fetch so tests never touch real manuscripts or a live host.
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
const instrumented = source.replace(
  'const editors=new Map()',
  'const editors=new Map();globalThis.createEditor=editor',
)
if (instrumented === source) throw Error('client.js instrumentation point moved')

function memoryStorage(map, isBroken) {
  const guard = () => { if (isBroken()) throw Error('storage unavailable') }
  return {
    get length() { guard(); return map.size },
    key(index) { guard(); return [...map.keys()][index] ?? null },
    getItem(key) { guard(); return map.get(key) ?? null },
    setItem(key, value) { guard(); map.set(key, String(value)) },
    removeItem(key) { guard(); map.delete(key) },
  }
}

export function createWorkspace(options = {}) {
  const files = new Map()
  const calls = []
  const storage = options.storage ?? new Map()
  const workspaces = new Map()
  let revision = 0
  let brokenStorage = false

  function put(path, text) {
    const version = 'v' + (++revision)
    files.set(path, {text, version})
    return version
  }
  for (const [path, value] of Object.entries(options.files ?? {})) {
    put(path, typeof value === 'string' ? value : value.text)
  }

  const control = {
    files, calls, storage,
    workspace: options.workspace ?? '/demo',
    offline: false,
    failSaves: null,
    failReads: null,
    failCreates: null,
    saveGate: null,
    readGate: null,
    lastPath: options.lastPath ?? '',
    set brokenStorage(value) { brokenStorage = value },
    get brokenStorage() { return brokenStorage },
    put,
    disk(path) { return files.get(path)?.text },
    version(path) { return files.get(path)?.version },
    drafts() {
      const drafts = []
      for (const [key, raw] of storage) {
        if (!key.startsWith('dsh-writing-stash:')) continue
        try { drafts.push({key, raw, ...JSON.parse(raw)}) } catch { drafts.push({key, raw}) }
      }
      return drafts
    },
  }

  function sessionStorageFor(sessionId) {
    if (!workspaces.has(sessionId)) workspaces.set(sessionId, new Map())
    return workspaces.get(sessionId)
  }

  async function handle(sessionId, data) {
    calls.push({sessionId, ...data})
    switch (data.action) {
      case 'read': {
        if (control.offline) throw new TypeError('Failed to fetch')
        const error = control.failReads?.(data)
        if (error) return {error}
        if (control.readGate) await control.readGate
        if (control.offline) throw new TypeError('Failed to fetch')
        const file = files.get(data.path)
        if (!file) return {error: '文件不存在'}
        if (data.version && data.version === file.version) return {unchanged: true, version: file.version}
        return {text: file.text, version: file.version, workspaceId: control.workspace, filePath: data.path}
      }
      case 'save': {
        if (control.offline) throw new TypeError('Failed to fetch')
        let error = control.failSaves?.(data)
        if (error) return {error}
        if (control.saveGate) await control.saveGate
        if (control.offline) throw new TypeError('Failed to fetch')
        error = control.failSaves?.(data)
        if (error) return {error}
        const file = files.get(data.path)
        if (!file) return {error: '文件不存在'}
        if (file.version !== data.version) return {error: '文件版本已变化，未覆盖'}
        return {version: put(data.path, data.text), workspaceId: control.workspace, filePath: data.path}
      }
      case 'create': {
        if (control.offline) throw new TypeError('Failed to fetch')
        const error = control.failCreates?.(data)
        if (error) return {error}
        if (typeof data.text !== 'string') return {error: '缺少正文'}
        if (files.has(data.path)) return {error: '文件已存在或版本已变化，未覆盖。用 open 打开已有文件或另选新文件名，禁止删除重建。', code: 'FS_ALREADY_EXISTS'}
        return {version: put(data.path, data.text), workspaceId: control.workspace, filePath: data.path}
      }
      case 'list':
        return {paths: [...files.keys()]}
      case 'last':
        if (control.offline) throw new TypeError('Failed to fetch')
        return control.lastPath ? {path: control.lastPath} : {}
      default:
        return {error: '未知操作'}
    }
  }

  function createEditor(sessionId = 'test', editorOptions = {}) {
    const localStorage = memoryStorage(storage, () => brokenStorage)
    const sessionStorage = memoryStorage(editorOptions.sessionStorage ?? sessionStorageFor(sessionId), () => brokenStorage)
    // Minimal React stand-in for rendering the registered slot components in
    // ui-contract tests. The editor itself only calls createEditor().
    const react = {
      createElement(type, props, ...children) {
        return {type, props: {...(props ?? {}), children}}
      },
      useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot() },
      useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
      useRef(initial) { return {current: initial} },
      useLayoutEffect() {},
      useEffect() {},
    }
    let plugin
    const sandbox = {
      crypto, AbortSignal, setTimeout, clearTimeout, setInterval, clearInterval, console, Intl,
      requestAnimationFrame: callback => setTimeout(callback, 0),
      cancelAnimationFrame: id => clearTimeout(id),
      localStorage,
      sessionStorage,
      window: {__ModuleLoader__: {load(entry) {
        plugin = entry.factory(name => name === 'react' ? react : {})
      }}},
      async fetch(url, request) {
        let data
        try { data = JSON.parse(request.body) } catch { return {ok: false, status: 400, json: async () => ({})} }
        const result = JSON.parse(JSON.stringify(await handle(sessionId, data)))
        return {ok: true, status: 200, json: async () => result}
      },
    }
    sandbox.window.localStorage = localStorage
    sandbox.window.sessionStorage = sessionStorage
    sandbox.window.addEventListener = () => {}
    sandbox.window.removeEventListener = () => {}
    vm.runInNewContext(instrumented, sandbox, {filename: 'client.js'})
    const model = sandbox.createEditor(sessionId)
    Object.defineProperty(model, 'plugin', {value: plugin})
    return model
  }

  return {control, createEditor, sessionStorageFor, storage}
}

export const createText = text => ({action: 'create', path: '父亲.md', text})
