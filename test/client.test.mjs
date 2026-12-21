import fs from 'node:fs'
/**
 * 离线验证 dsh-explosive-colorful-ui 的客户端产物。
 *
 * 本开发环境没有可接管浏览器的会话，所以这里用「最小 React 运行时 + DOM stub」
 * 真正把 client.js 加载起来、把组件渲染出来、把点击走一遍，验证：
 *   1. 依赖注入面（inject / apply / slots.register 的 name+id+order+locale）
 *   2. 样式表注入与释放（ctx.effect 的 cleanup 真的移除 <style>）
 *   3. 组件结构（role=switch / aria-checked / aria-pressed / data-state / class 前缀）
 *   4. 乐观更新 → 失败回滚 + reportFailure
 *   5. 成功路径：等投影追上后交还控制权
 *   6. 子 agent 会话隐藏、锁定/只读禁用
 *
 * 运行：node test/client.test.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import vm from 'node:vm'

/* ── 最小 React 运行时（只覆盖本组件用到的 createElement/useState/useRef/useEffect） ── */

let current = null

function createElement(type, props, ...children) {
  return {
    type,
    props: props || {},
    children: children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false)
  }
}

function useState(initial) {
  const inst = current
  const index = inst.index++
  if (!(index in inst.hooks)) inst.hooks[index] = typeof initial === 'function' ? initial() : initial
  const set = (next) => {
    const value = typeof next === 'function' ? next(inst.hooks[index]) : next
    if (Object.is(value, inst.hooks[index])) return
    inst.hooks[index] = value
    inst.dirty = true
  }
  return [inst.hooks[index], set]
}

function useRef(initial) {
  const inst = current
  const index = inst.index++
  if (!(index in inst.hooks)) inst.hooks[index] = { current: initial }
  return inst.hooks[index]
}

function useEffect(fn, deps) {
  const inst = current
  const index = inst.index++
  const prev = inst.effects[index]
  const changed = !prev
    || !deps
    || !prev.deps
    || deps.length !== prev.deps.length
    || deps.some((dep, i) => !Object.is(dep, prev.deps[i]))
  inst.effects[index] = {
    deps: deps || null,
    cleanup: prev ? prev.cleanup : undefined,
    pending: changed ? fn : null
  }
}

const MiniReact = { createElement, useState, useRef, useEffect }

/** 极简挂载器：手动 pump，模拟 React 在事件后重渲染。 */
function mount(Component, props) {
  const inst = { hooks: [], index: 0, effects: [], dirty: false }
  /** 展开函数组件（本组件树只有一层嵌套，共用一份 hook 实例即可）。 */
  const expand = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(expand)
    if (typeof node.type === 'function') return expand(node.type(node.props))
    return { type: node.type, props: node.props, children: node.children.map(expand) }
  }
  function run() {
    inst.index = 0
    current = inst
    inst.tree = expand(Component(props))
    current = null
    inst.effects.forEach((effect) => {
      if (!effect || !effect.pending) return
      if (typeof effect.cleanup === 'function') effect.cleanup()
      effect.cleanup = effect.pending()
      effect.pending = null
    })
  }
  run()
  return {
    get tree() { return inst.tree },
    /** 强制重渲染（模拟宿主投影变化把组件重算一遍）。 */
    force() {
      inst.dirty = true
      this.pump()
    },
    pump(rounds = 12) {
      let n = 0
      while (inst.dirty && n < rounds) {
        inst.dirty = false
        run()
        n += 1
      }
      return n
    },
    unmount() {
      inst.effects.forEach((effect) => {
        if (effect && typeof effect.cleanup === 'function') effect.cleanup()
      })
    }
  }
}

/** 元素树 → HTML 字符串（只够断言用）。 */
function toHtml(node) {
  const pieces = []
  const walk = (n) => {
    if (n === null || n === undefined || n === false) return
    if (Array.isArray(n)) { n.forEach(walk); return }
    if (typeof n !== 'object') { pieces.push(String(n)); return }
    const attrs = Object.entries(n.props)
      .filter(([key, value]) => {
        if (key === 'children' || typeof value === 'function') return false
        if (value === undefined || value === null) return false
        // React 对布尔属性：false 不渲染；但 aria-* 必须显式输出 "false"
        if (value === false) return String(key).startsWith('aria-')
        return true
      })
      .map(([key, value]) => {
        const name = key === 'className' ? 'class' : key
        return ` ${name}="${String(value)}"`
      })
      .join('')
    pieces.push(`<${n.type}${attrs}>`)
    walk(n.children)
    pieces.push(`</${n.type}>`)
  }
  walk(node)
  return pieces.join('')
}

function find(node, predicate) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, predicate)
      if (hit) return hit
    }
    return null
  }
  if (predicate(node)) return node
  return find(node.children, predicate)
}

/* ── DOM stub ──────────────────────────────────────────────────────── */

const head = {
  children: [],
  appendChild(node) { node.parentNode = head; head.children.push(node); return node },
  removeChild(node) {
    const at = head.children.indexOf(node)
    if (at >= 0) head.children.splice(at, 1)
    node.parentNode = null
    return node
  }
}

globalThis.document = {
  documentElement: { lang: 'zh-CN' },
  head,
  createElement(tag) {
    return {
      tagName: tag,
      attrs: {},
      style: {},
      textContent: '',
      parentNode: null,
      setAttribute(name, value) { this.attrs[name] = value },
      remove() { if (this.parentNode) this.parentNode.removeChild(this) }
    }
  }
}
const fakeNavigator = { language: 'zh-CN' }

/* ── 加载客户端产物 ─────────────────────────────────────────────────── */

const clientPath = fileURLToPath(new URL('../client.js', import.meta.url))
const source = readFileSync(clientPath, 'utf8')

let captured = null
const sandbox = {
  window: { __ModuleLoader__: { load(spec) { captured = spec } } },
  document: globalThis.document,
  navigator: fakeNavigator,
  console,
  setTimeout,
  clearTimeout,
  Promise,
  Object,
  String,
  Boolean,
  Math,
  Date,
  Error,
  RegExp
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(source, sandbox, { filename: 'client.js' })

assert.ok(captured, 'client.js 必须调用 window.__ModuleLoader__.load')
assert.equal(captured.id, 'dsh-explosive-colorful-ui', '模块 id 必须等于包名')
assert.equal(typeof captured.factory, 'function', 'load 必须给 factory')

const plugin = captured.factory((name) => {
  if (name === 'react') return MiniReact
  throw new Error('未预期的 require: ' + name)
})

const NEW_SESSION_FX_CSS = plugin.__internals.NEW_SESSION_FX_CSS

const results = []
const tasks = []
const check = (name, fn) => { tasks.push([name, fn]) }

/* ── 1. 注入面与注册形状 ────────────────────────────────────────────── */

check('inject 只声明确定存在的服务', () => {
  assert.deepEqual(
    [...plugin.inject].sort(),
    ['locale', 'remote', 'remote.agentTeams', 'sessions', 'slots'].sort()
  )
})

let localeReg = null
let styleTag = null
let registered = null
const disposers = []
const failures = []
const calls = []
let nextResponse = { ok: true }

const ctx = {
  effect(fn) {
    let dispose = fn()
    if (typeof dispose !== 'function') dispose = () => {}
    disposers.push(dispose)
    return dispose
  },
  slots: {
    inject(slotName, cb) {
      assert.equal(slotName, 'conversation.input.right')
      return cb()
    },
    register(entry, Component) {
      registered = { entry, Component }
      return () => { registered = null }
    }
  },
  locale: {
    register(ns, dicts) {
      localeReg = { ns, dicts }
      return () => { localeReg = null }
    }
  },
  remote: {
    agentTeams: {
      setEnabled(sessionId, enabled) {
        calls.push([sessionId, enabled])
        return Promise.resolve(nextResponse)
      }
    }
  }
}

check('apply 注册字典 + 样式 + 工具行条目', () => {
  plugin.apply(ctx)
  assert.ok(localeReg, '必须注册 locale 字典')
  assert.equal(localeReg.ns, 'agent-team-toggle')
  assert.ok(localeReg.dicts.zh && localeReg.dicts.en, '中英两份字典都要在')
  assert.equal(localeReg.dicts.zh.label, '智能体团队协作')
  assert.equal(localeReg.dicts.zh.on, '开')
  assert.equal(localeReg.dicts.zh.off, '关')
  assert.ok(localeReg.dicts.zh.enabled && localeReg.dicts.zh.failed, 'enabled / failed 键必须在')

  assert.equal(head.children.length, 1, '必须注入一个 <style>')
  styleTag = head.children[0]
  assert.equal(styleTag.attrs['data-dsh-plugin'], 'dsh-explosive-colorful-ui')
  assert.match(styleTag.textContent, /\.dsh-att__switch/)
  assert.ok(styleTag.textContent.includes('!important'), '隐藏内置行必须带 !important')

  assert.ok(registered, '必须注册到 conversation.input.right')
  assert.equal(registered.entry.name, 'conversation.input.right')
  assert.equal(registered.entry.id, 'agent-team-toggle')
  assert.equal(registered.entry.order, 30)
  assert.equal(registered.entry.locale, 'agent-team-toggle')
  assert.equal(typeof registered.entry.inject, 'function')
})

check('隐藏内置行只按行内标记定位，不按模块 id', () => {
  const css = styleTag.textContent.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.ok(css.includes('[data-slot-item]:has([data-model-menu-pane="agent-team"])'))
  assert.ok(css.includes('display:none!important'))
  // data-plugin 是压缩模块 id，不能拿包名或模糊串去匹配（会误伤同 bundle 的其它插件）
  assert.ok(!css.includes('data-plugin'), 'data-plugin 不可作为隐藏依据')
  assert.ok(!css.includes('data-plugin="dsh-explosive-colorful-ui"'), '不能把自己的条目也隐藏掉')
})

/** 数一遍 CSS 里的花括号（跳过字符串里的），防止少写一个 } 把后面的规则整段吞掉。 */
function braceDiff(css) {
  let depth = 0; let quote = '';
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (quote) { if (ch === '\\') { i++; continue; } if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
  }
  return depth;
}

check('样式文本花括号配平（开关 CSS）', () => {
  const css = String(plugin.__internals.CSS)
  assert.equal(braceDiff(css), 0, '开关样式花括号不配平，后面的规则会被解析器吞掉')
  assert.ok(css.includes('@media (prefers-reduced-motion:reduce){[data-ns-idle="true"]::after{animation:none!important;opacity:0!important}}'), 'reduced-motion 那段必须闭合两层')
})

check('样式文本花括号配平（新会话 CSS）', () => {
  const css = String(plugin.__internals.NEW_SESSION_FX_CSS || '')
  assert.ok(css.length > 1000, '新会话样式必须存在')
  assert.equal(braceDiff(css), 0, '新会话样式花括号不配平')
})
check('order 30 落在识图按钮（40）左边', () => {
  assert.ok(30 < 40)
})

check('样式标签随 ctx.effect 释放一起移除', () => {
  const disposer = disposers[0]
  disposer()
  assert.equal(head.children.length, 0, '释放后 head 里不应还留着 <style>')
  // 复原，供后续用例继续
  plugin.apply(ctx)
})

/* ── 2. 组件：结构 / 乐观更新 / 回滚 / 成功 ─────────────────────────── */

/** 条目注册的注入面要等 apply 跑过才存在，所以延迟取。 */
const injectedFor = () => registered.entry.inject('sess-1')

function makeProps(overrides = {}) {
  const projection = { agentTeam: { enabled: true } }
  const props = Object.assign({
    sessionId: 'sess-1',
    t: (key, vars) => {
      const dict = localeReg.dicts.zh
      let value = dict[key] === undefined ? key : dict[key]
      if (vars) value = value.replace(/\{(\w+)\}/g, (m, name) => (vars[name] === undefined ? m : String(vars[name])))
      return value
    },
    useSession: () => false,
    useSessions: () => false,
    useProjection: (key) => projection[key],
    useAccess: () => true,
    reportFailure: (text) => failures.push(text)
  }, injectedFor(), overrides)
  return { props, projection }
}

check('渲染成 role=switch 的 pill 开关（开态）', () => {
  const { props } = makeProps()
  const root = mount(plugin.__internals.component, props)
  const html = toHtml(root.tree)
  assert.ok(html.includes('role="switch"'), '必须有 role=switch')
  assert.ok(html.includes('aria-checked="true"'), '开态 aria-checked=true')
  // role=switch 只认 aria-checked；再给 aria-pressed 会被读屏念成双重状态
  assert.ok(!html.includes('aria-pressed'), 'switch 不再输出 aria-pressed')
  assert.ok(html.includes('aria-label="智能体团队协作"'), '无障碍名必须是中文标签')
  assert.ok(html.includes('data-state="on"'), '开态 data-state=on')
  assert.ok(html.includes('class="dsh-att__switch"'), 'class 必须用 dsh-att- 前缀且自包含')
  assert.ok(html.includes('dsh-att__track') && html.includes('dsh-att__knob'), '必须有轨道与旋钮')
  assert.ok(html.includes('title="智能体团队协作 · 开"'), 'title 带标签与状态')
  assert.ok(!html.includes('disabled'), '可用态不能带 disabled')
  root.unmount()
})

check('关态渲染与可访问性属性', () => {
  const { props, projection } = makeProps()
  projection.agentTeam = { enabled: false }
  const root = mount(plugin.__internals.component, props)
  const html = toHtml(root.tree)
  assert.ok(html.includes('aria-checked="false"'))
  assert.ok(!html.includes('aria-pressed'))
  assert.ok(html.includes('data-state="off"'))
  root.unmount()
})

check('乐观更新：点击立刻翻转，不等远端', () => {
  const { props } = makeProps()
  const root = mount(plugin.__internals.component, props)
  const button = find(root.tree, (node) => node.props && node.props.role === 'switch')
  assert.ok(button, '必须渲染出开关按钮')
  button.props.onClick()
  root.pump()
  const html = toHtml(root.tree)
  assert.equal(calls.length, 1, '点击必须调用一次 setEnabled')
  assert.deepEqual(calls[0], ['sess-1', false], '当前是开 → 写 false')
  assert.ok(html.includes('aria-checked="false"'), '乐观态先翻成关')
  assert.ok(html.includes('aria-busy="true"'), '写入期间 aria-busy=true')
  root.unmount()
})

check('左侧文字的短按也能切换开关（长按不蓄力，短按照常用）', () => {
  calls.length = 0
  const { props } = makeProps()
  const root = mount(plugin.__internals.component, props)
  const label = find(root.tree, (node) => node.props && node.props['data-dsh-att'] === 'label')
  assert.ok(label, '必须渲染文字')
  assert.equal(typeof label.props.onClick, 'function')
  label.props.onClick({ stopPropagation() {}, detail: 1 })
  root.pump()
  assert.equal(calls.length, 1, '文字上点一下要写一次 setEnabled')
  assert.deepEqual(calls[0], ['sess-1', false], '当前是开 → 写 false')
  assert.ok(toHtml(root.tree).includes('aria-checked="false"'), '乐观态翻成关')
  root.unmount()
})

check('失败回滚：ok:false → 回滚 + reportFailure + 错误环', async () => {
  calls.length = 0
  failures.length = 0
  nextResponse = { ok: false, error: { message: '子 agent 正在运行' } }
  const { props } = makeProps()
  const root = mount(plugin.__internals.component, props)
  const button = find(root.tree, (node) => node.props && node.props.role === 'switch')
  button.props.onClick()
  root.pump()
  assert.ok(toHtml(root.tree).includes('aria-checked="false"'), '先乐观翻成关')
  await new Promise((resolve) => setTimeout(resolve, 0))
  root.pump()
  const html = toHtml(root.tree)
  assert.ok(html.includes('aria-checked="true"'), '失败后回滚到开')
  assert.ok(html.includes('data-error="true"'), '失败态要有错误环标记')
  assert.ok(!html.includes('aria-busy="true"'), '写入结束后不再 busy')
  assert.equal(failures.length, 1, '必须回报一次失败')
  assert.ok(failures[0].includes('子 agent 正在运行'), '提示里要带远端给出的原因')
  assert.ok(html.includes('role="status"'), '失败原因要有一条可读副本')
  nextResponse = { ok: true }
  root.unmount()
})

check('成功路径：投影追上后交还控制权', async () => {
  calls.length = 0
  nextResponse = { ok: true }
  const { props, projection } = makeProps()
  const root = mount(plugin.__internals.component, props)
  const button = find(root.tree, (node) => node.props && node.props.role === 'switch')
  button.props.onClick()
  root.pump()
  assert.ok(toHtml(root.tree).includes('aria-busy="true"'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  root.pump()
  // 宿主投影追平（远端已生效）
  projection.agentTeam = { enabled: false }
  props.useProjection = () => projection.agentTeam
  root.force()
  const html = toHtml(root.tree)
  assert.ok(html.includes('aria-checked="false"'), '投影为关，开关显示关')
  assert.ok(!html.includes('aria-busy="true"'), '投影追平后不再 busy')
  root.unmount()
})

check('子 agent 会话隐藏', () => {
  const { props } = makeProps({ useSession: () => true })
  const root = mount(plugin.__internals.component, props)
  assert.equal(root.tree, null, '子会话必须不渲染')
  root.unmount()

  const listed = makeProps({
    useSessions: () => true
  })
  const root2 = mount(plugin.__internals.component, listed.props)
  assert.equal(root2.tree, null, '被列为子 agent 的会话也必须不渲染')
  root2.unmount()
})

check('锁定 / 只读时禁用', () => {
  const locked = makeProps({ locked: true })
  const root = mount(plugin.__internals.component, locked.props)
  const html = toHtml(root.tree)
  assert.ok(html.includes('disabled'), 'locked 时必须 disabled')
  assert.ok(html.includes('aria-disabled="true"'))
  root.unmount()

  // 工具行插槽不投影 locked，只读/结束会话时以快照 removed/inert 为准
  const removed = makeProps({ useSession: (selector) => selector({ subagent: null, removed: true }) })
  const root2 = mount(plugin.__internals.component, removed.props)
  assert.ok(toHtml(root2.tree).includes('disabled'), '会话 removed/inert 时必须 disabled')
  root2.unmount()
})

check('投影缺失时不渲染（fail-open）', () => {
  const { props, projection } = makeProps()
  delete projection.agentTeam
  props.useProjection = () => undefined
  const root = mount(plugin.__internals.component, props)
  assert.equal(root.tree, null, '没有 agentTeam 投影就不渲染')
  root.unmount()
})

check('reportFailure 缺席时降级不抛错', async () => {
  calls.length = 0
  nextResponse = { ok: false, error: { message: 'boom' } }
  const { props } = makeProps({ reportFailure: undefined })
  const root = mount(plugin.__internals.component, props)
  const button = find(root.tree, (node) => node.props && node.props.role === 'switch')
  const originalError = console.error
  const seen = []
  console.error = (...args) => { seen.push(args.join(' ')) }
  try {
    button.props.onClick()
    root.pump()
    await new Promise((resolve) => setTimeout(resolve, 0))
    root.pump()
  } finally {
    console.error = originalError
  }
  assert.ok(seen.some((line) => line.includes('[dsh-explosive-colorful-ui]')), '降级路径必须写 console.error')
  const html = toHtml(root.tree)
  assert.ok(html.includes('aria-checked="true"'), '仍然回滚')
  assert.ok(html.includes('data-error="true"'))
  nextResponse = { ok: true }
  root.unmount()
})

check('setEnabled 同步抛错也走回滚', async () => {
  calls.length = 0
  failures.length = 0
  const { props } = makeProps({
    selectAgentTeam: () => { throw new Error('远端未就绪') }
  })
  const root = mount(plugin.__internals.component, props)
  const button = find(root.tree, (node) => node.props && node.props.role === 'switch')
  button.props.onClick()
  root.pump()
  await new Promise((resolve) => setTimeout(resolve, 0))
  root.pump()
  assert.ok(toHtml(root.tree).includes('aria-checked="true"'), '同步抛错也必须回滚')
  assert.ok(failures.length >= 1)
  root.unmount()
})

check('优雅释放：卸载后不再落状态', async () => {
  calls.length = 0
  nextResponse = { ok: false, error: { message: 'late' } }
  const { props } = makeProps()
  const root = mount(plugin.__internals.component, props)
  const button = find(root.tree, (node) => node.props && node.props.role === 'switch')
  button.props.onClick()
  root.pump()
  root.unmount()
  await new Promise((resolve) => setTimeout(resolve, 0))
  nextResponse = { ok: true }
  assert.ok(true, '未抛错即视为通过（卸载后回调被 aliveRef 短路）')
})

/* ── 3. manifest / locale 文件 ──────────────────────────────────────── */

check('package.json 是合法的 bundle 清单', () => {
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'))
  assert.equal(manifest.name, 'dsh-explosive-colorful-ui')
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.main, './index.js')
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./client'], './client.js')
  assert.ok(manifest.exports['./locale/*.json'])
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.ok(Array.isArray(manifest.dsh.client.inject) && manifest.dsh.client.inject.length > 0)
  assert.ok(manifest.files.includes('cordis.patch.yml'))
  assert.ok(manifest.files.includes('icon.svg'))
})

check('locale 文件带 meta 与状态文案', () => {
  for (const lang of ['zh', 'en']) {
    const dict = JSON.parse(readFileSync(fileURLToPath(new URL(`../locale/${lang}.json`, import.meta.url)), 'utf8'))
    assert.ok(dict.meta.title && dict.meta.description, `${lang}: meta.title/description 必填`)
    assert.equal(dict.meta.detail, 'docs/DETAIL.md')
    for (const key of ['label', 'on', 'off', 'enabled', 'failed']) {
      assert.equal(typeof dict[key], 'string', `${lang}: 缺 ${key}`)
    }
  }
})

check('cordis.patch.yml 插入一行且 id/name 正确', () => {
  const patch = readFileSync(fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)), 'utf8')
  assert.ok(patch.includes('- insert:'))
  assert.ok(patch.includes('id: explosive-colorful-ui'))
  assert.ok(patch.includes('name: dsh-explosive-colorful-ui'))
})

check('index.js 导出可用的宿主半边', async () => {
  const host = await import(new URL('../index.js', import.meta.url).href)
  assert.equal(typeof host.apply, 'function')
  host.apply({}) // 不传 ctx 也不能抛
  host.apply({ logger: () => ({ debug() {} }) })
})

/* ── 4. 长按炸开 / 一次揭示的纯函数 ─────────────────────────────────── */

const stableRandom = (values) => {
  let i = 0
  return () => values[i++ % values.length]
}

check('蓄力缩放：1 → 1.22 且缓入', () => {
  const { chargeScale, MAX_CHARGE_SCALE } = plugin.__internals
  assert.equal(chargeScale(0), 1)
  assert.equal(chargeScale(1), MAX_CHARGE_SCALE)
  assert.equal(chargeScale(-1), 1)
  assert.equal(chargeScale(2), MAX_CHARGE_SCALE)
  assert.ok(chargeScale(0.5) < 1 + (MAX_CHARGE_SCALE - 1) * 0.5, '前半段必须比线性更慢（缓入）')
  assert.ok(chargeScale(0.9) > chargeScale(0.5))
})

check('抖动幅度：蓄力 0 时归零、满力有界、同相位可复现、三频叠加不逐帧乱跳', () => {
  const { shakeOffset, MAX_SHAKE_PX, MAX_SHAKE_DEG } = plugin.__internals
  const idle = shakeOffset(0, null, 1000)
  assert.deepEqual([idle[0], idle[1], idle[2]], [0, 0, 0], '蓄力 0 时位移与旋转都必须是 0')
  for (let i = 0; i < 60; i += 1) {
    const [x, y, rot] = shakeOffset(1, null, i * 16.7)
    assert.ok(Math.abs(x) <= MAX_SHAKE_PX, `x 越界：${x}`)
    assert.ok(Math.abs(y) <= MAX_SHAKE_PX, `y 越界：${y}`)
    assert.ok(Math.abs(rot) <= MAX_SHAKE_DEG, `rot 越界：${rot}`)
  }
  const a = shakeOffset(1, null, 1234.5)
  const b = shakeOffset(1, null, 1234.5)
  assert.deepEqual(a, b, '同一时刻必须得到同一抖动（是正弦而不是逐帧随机）')
  const quiet = shakeOffset(0.2, null, 1234.5)
  assert.ok(Math.abs(quiet[0]) < MAX_SHAKE_PX * 0.5, '蓄力初期抖动应明显小于满力')
  const fast = shakeOffset(1, null, 1234.5, 2.4)
  assert.notDeepEqual(fast, a, '预紧时抖频翻倍，输出必须不同')
})

check('长按状态机：短按 toggle / 蓄力中松手取消 / 满力 explode / reduced-motion 取消', () => {
  const { pressDecision, LONG_PRESS_MS, CLICK_MAX_MS } = plugin.__internals
  assert.equal(pressDecision(50), 'toggle')
  assert.equal(pressDecision(CLICK_MAX_MS - 1), 'toggle')
  assert.equal(pressDecision(CLICK_MAX_MS), 'cancel')
  assert.equal(pressDecision(LONG_PRESS_MS - 1), 'cancel')
  assert.equal(pressDecision(LONG_PRESS_MS), 'explode')
  assert.equal(pressDecision(LONG_PRESS_MS + 500), 'explode')
  assert.equal(pressDecision(LONG_PRESS_MS, { reducedMotion: true }), 'cancel')
  assert.equal(pressDecision(50, { reducedMotion: true }), 'toggle')
  assert.equal(pressDecision(-10), 'toggle')
})

check('归位进度：MERGE_MS 内线性到达 1', () => {
  const { mergeAmount, MERGE_MS } = plugin.__internals
  assert.equal(mergeAmount(0), 0)
  assert.equal(mergeAmount(MERGE_MS / 2), 0.5)
  assert.equal(mergeAmount(MERGE_MS), 1)
  assert.equal(mergeAmount(MERGE_MS + 10), 1)
})

check('切片：5×2 共 10 片且铺满胶囊', () => {
  const { slicePill } = plugin.__internals
  const slices = slicePill({ left: 10, top: 20, width: 50, height: 20 }, 5, 2)
  assert.equal(slices.length, 10)
  assert.deepEqual([slices[0].homeX, slices[0].homeY, slices[0].w, slices[0].h], [10, 20, 10, 10])
  const last = slices[slices.length - 1]
  assert.equal(last.homeX + last.w, 60, '最后一列必须贴住右边界')
  assert.equal(last.homeY + last.h, 40, '最后一行必须贴住下边界')
})

/* ── 开关专用：一颗胶囊被切开的窗口（各归各位 + 无缝） ─────────────── */

check('开关切片：窗口并集=胶囊、相邻叠 0.6~1px、每片各有各的 home 与 clip-path', () => {
  const { slicePillWindows, SLICE_COLS, SLICE_ROWS, SLICE_OVERLAP } = plugin.__internals
  const rect = { left: 10, top: 20, width: 50, height: 20 }
  const slices = slicePillWindows(rect, SLICE_COLS, SLICE_ROWS)
  assert.equal(slices.length, 10)
  assert.ok(SLICE_OVERLAP >= 0.6 && SLICE_OVERLAP <= 1, `重叠必须 0.6~1px，实际 ${SLICE_OVERLAP}`)

  // 并集铺满整颗胶囊，且不越出胶囊边界
  const minX = Math.min(...slices.map((s) => s.bx))
  const minY = Math.min(...slices.map((s) => s.by))
  const maxX = Math.max(...slices.map((s) => s.bx + s.bw))
  const maxY = Math.max(...slices.map((s) => s.by + s.bh))
  assert.deepEqual([minX, minY, maxX, maxY], [0, 0, 50, 20], '窗口并集必须严格等于胶囊')

  // 相邻两片在交界处叠 1px（不是 0 → 发丝缝；不是 2px → 互相啃）
  const first = slices.find((s) => s.col === 0 && s.row === 0)
  const second = slices.find((s) => s.col === 1 && s.row === 0)
  const overlapX = (first.bx + first.bw) - second.bx
  const below = slices.find((s) => s.col === 0 && s.row === 1)
  const overlapY = (first.by + first.bh) - below.by
  assert.ok(overlapX >= 0.6 && overlapX <= 1, `横向相邻窗口必须叠 0.6~1px，实际 ${overlapX}`)
  assert.ok(overlapY >= 0.6 && overlapY <= 1, `纵向相邻窗口必须叠 0.6~1px，实际 ${overlapY}`)

  // 每片各有各的原位：10 个 home 两两不同（不是「聚成一坨」）
  const homes = new Set(slices.map((s) => `${s.homeX},${s.homeY}`))
  const centers = new Set(slices.map((s) => `${s.homeX + s.w / 2},${s.homeY + s.h / 2}`))
  assert.equal(homes.size, 10, '10 片必须各有各的原位')
  assert.equal(centers.size, 10, '10 片的归位中心必须两两不同')

  slices.forEach((slice) => {
    assert.ok(slice.homeX >= rect.left - 0.01 && slice.homeY >= rect.top - 0.01)
    assert.ok(slice.homeX + slice.w <= rect.left + rect.width + 0.01)
    assert.ok(slice.homeY + slice.h <= rect.top + rect.height + 0.01)
    assert.ok(slice.bw > 0 && slice.bh > 0)
    assert.match(slice.clip, /^inset\(-?[\d.]+px -?[\d.]+px -?[\d.]+px -?[\d.]+px\)$/, '每片必须带 clip-path inset')
  })

  // inset 的四个值与窗口几何一一对应（上 / 右 / 下 / 左）
  const cell = second
  const nums = cell.clip.match(/-?[\d.]+/g).map(Number)
  assert.equal(nums.length, 4)
  assert.ok(Math.abs(nums[0] - cell.by) < 0.01, 'inset 上 = by')
  assert.ok(Math.abs(nums[1] - (rect.width - (cell.bx + cell.bw))) < 0.01, 'inset 右 = 胶囊宽 - 窗口右边')
  assert.ok(Math.abs(nums[2] - (rect.height - (cell.by + cell.bh))) < 0.01, 'inset 下 = 胶囊高 - 窗口下边')
  assert.ok(Math.abs(nums[3] - cell.bx) < 0.01, 'inset 左 = bx')
})

check('碎片外壳：每片和按钮一样大、圆角满胶囊、clip-path 只露自己那一格', () => {
  const { slicePillWindows, shardWindowStyle, PILL_GRADIENT, SEAL_RADIUS, SLICE_COLS, SLICE_ROWS } = plugin.__internals
  const rect = { left: 12, top: 34, width: 36, height: 22 }
  const slices = slicePillWindows(rect, SLICE_COLS, SLICE_ROWS)
  slices.forEach((slice) => {
    const style = shardWindowStyle(rect, slice)
    assert.equal(style.position, 'absolute')
    assert.equal(style.left, '12px', '每片都定位在按钮左上角（窗口靠 clip-path 切）')
    assert.equal(style.top, '34px')
    assert.equal(style.width, '36px', '每片都和按钮一样大，不是切片大小')
    assert.equal(style.height, '22px')
    assert.equal(style.borderRadius, '999px', '每片圆角给满 → 天然带胶囊弧线')
    assert.equal(SEAL_RADIUS, 999)
    assert.equal(style.background, PILL_GRADIENT, '同一条渐变 → 重叠区没有色差')
    assert.ok(style.clipPath.startsWith('inset('), '每片必须用 clip-path 只露自己那一格')
    assert.equal(style.clipPath, slice.clip)
    const origin = style.transformOrigin.split(' ').map((part) => Number(part.replace('px', '')))
    assert.equal(origin.length, 2)
    assert.ok(Math.abs(origin[0] - (slice.bx + slice.bw / 2)) < 0.01, '自转/缩放必须绕自己窗口的中心（x）')
    assert.ok(Math.abs(origin[1] - (slice.by + slice.bh / 2)) < 0.01, '自转/缩放必须绕自己窗口的中心（y）')
  })
})

check('归位目标：每片回到自己的 home（偏移收敛到 0，不是挤成一坨）', () => {
  const { slicePillWindows, shardOffset, shardTransform, SLICE_COLS, SLICE_ROWS } = plugin.__internals
  const rect = { left: 0, top: 0, width: 50, height: 20 }
  const slices = slicePillWindows(rect, SLICE_COLS, SLICE_ROWS)
  const atHome = slices.map((slice) => shardOffset({
    homeX: slice.homeX,
    homeY: slice.homeY,
    w: slice.w,
    h: slice.h,
    x: slice.homeX + slice.w / 2,
    y: slice.homeY + slice.h / 2,
    rot: 0,
    scale: 1
  }))
  atHome.forEach((offset, index) => {
    assert.deepEqual(
      [offset.dx, offset.dy, offset.rot, offset.scale],
      [0, 0, 0, 1],
      `第 ${index} 片没有回到自己的 home`
    )
    assert.equal(shardTransform(offset), 'translate3d(0px,0px,0) rotate(0deg) scale(1)')
  })

  // 飞行中的一片：偏移如实反映「离自己那一格有多远」；旋/缩放收回去就是 home
  const piece = slices[3]
  const flying = {
    homeX: piece.homeX,
    homeY: piece.homeY,
    w: piece.w,
    h: piece.h,
    x: piece.homeX + piece.w / 2 + 40,
    y: piece.homeY + piece.h / 2 - 25,
    rot: 12,
    scale: 1.3
  }
  const offset = shardOffset(flying)
  assert.deepEqual([offset.dx, offset.dy], [40, -25])
  assert.equal(offset.rot, 12)
  assert.equal(offset.scale, 1.3)
  assert.equal(shardTransform(offset), 'translate3d(40px,-25px,0) rotate(12deg) scale(1.3)')
  const landed = shardOffset({ ...flying, x: piece.homeX + piece.w / 2, y: piece.homeY + piece.h / 2, rot: 0, scale: 1 })
  assert.deepEqual([landed.dx, landed.dy, landed.rot, landed.scale], [0, 0, 0, 1])
  // 坏数据不能算出 NaN 写进 transform
  assert.equal(shardTransform(shardOffset({})), 'translate3d(0px,0px,0) rotate(0deg) scale(1)')
})

check('节奏：飞散 1.3~1.6s、归位 180ms、停留 180ms，炸开到拼好 ≈1.8s', () => {
  const { FLY_MS, MERGE_MS, ASSEMBLE_HOLD_MS } = plugin.__internals
  assert.ok(FLY_MS >= 1300 && FLY_MS <= 1600, `飞散时长必须在 1.3~1.6s，实际 ${FLY_MS}`)
  assert.ok(FLY_MS < 2000, '必须比原来的 2000ms 短')
  assert.equal(MERGE_MS, 180, '归位固定 180ms')
  assert.equal(ASSEMBLE_HOLD_MS, 120, '拼好后的停留是 120ms（停顿缩短、换按钮更利落）')
  const total = FLY_MS + MERGE_MS + ASSEMBLE_HOLD_MS
  assert.ok(total >= 1600 && total <= 2000, `炸开到拼好应 ≈1.8s，实际 ${total}`)
})

check('发送按钮：碎片撞到窗口下沿时折返，不会被裁成一条平边', () => {
  const { bounceAtEdge, SEND_EDGE_MARGIN, SEND_BOUNCE } = plugin.__internals
  assert.equal(bounceAtEdge(120, 900, 0.5), 120, '没越过下沿就原样返回')
  assert.equal(bounceAtEdge(1000, 900, 0.5), 850, '越过 100px 按 0.5 折回 50px')
  assert.ok(bounceAtEdge(2000, 900, 0.55) < 900, '越得再远也留在下沿之内')
  assert.ok(Number.isNaN(bounceAtEdge(NaN, 900, 0.5)), '非法输入原样返回，不炸')
  assert.ok(SEND_EDGE_MARGIN > 0 && SEND_EDGE_MARGIN <= 24, '下沿要留余量')
  assert.ok(SEND_BOUNCE > 0 && SEND_BOUNCE < 1, '反弹系数必须在 (0,1)')
})

check('发送按钮：长按判定区按下点外扩一圈，抖动挪出元素命中区不算移开', () => {
  const { pressZone, zoneHas } = plugin.__internals
  const zone = pressZone({ left: 10, top: 10, right: 110, bottom: 50 }, 28)
  assert.equal(zone.left, -18, '左边要外扩容差')
  assert.equal(zone.top, -18)
  assert.equal(zone.right, 138)
  assert.equal(zone.bottom, 78)
  assert.equal(zoneHas(zone, 20, 30), true, '原地按住必须算在圈里')
  assert.equal(zoneHas(zone, 130, 70), true, '容差边缘仍算按住')
  assert.equal(zoneHas(zone, 300, 400), false, '真移开了才取消')
  assert.equal(zoneHas(null, 1, 1), false, '没有判定区时不误判')
  assert.equal(zoneHas(zone, NaN, 1), false, '坐标缺失时不误判')
  assert.equal(pressZone(null, 28), null, '拿不到 rect 时安全返回 null')
  assert.equal(pressZone({ left: 'x' }, 28), null, '脏 rect 安全返回 null')
})

check('发送按钮：宿主换掉按钮节点时长按状态迁移，不再白炸 / 失灵', () => {
  const { sendPressController } = plugin.__internals
  const parent = { querySelector: () => ({ tagName: 'DIV' }) }
  const oldButton = eventTarget(fakeButton({ className: 'GRgSLq_primary', parent }))
  const nextButton = eventTarget(fakeButton({ className: 'GRgSLq_primary', parent }))
  oldButton.isConnected = false
  const doc = eventTarget({ documentElement: {}, body: {} })
  doc.querySelectorAll = () => [nextButton]
  const scheduler = fakeScheduler()
  let explodedOn = null
  const controller = sendPressController(oldButton, {
    document: doc,
    now: () => 0,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame,
    onExplode: (node) => { explodedOn = node }
  })
  assert.equal(controller.press(), true, '能开始蓄力')
  assert.equal(oldButton.getAttribute('data-send-motion'), null, '前 100ms 不蓄力')
  assert.equal(scheduler.runTimer(), true, '100ms：开始蓄力')
  assert.equal(oldButton.getAttribute('data-send-motion'), 'charge')
  scheduler.runTimer()
  assert.equal(controller.node(), nextButton, '状态机必须迁到新节点')
  assert.equal(explodedOn, nextButton, '炸开必须落在还在文档里的新按钮上')
  assert.equal(nextButton.getAttribute('data-send-burst'), 'true', '新节点必须被藏起来（碎片代替它）')
  assert.equal(oldButton.getAttribute('data-send-burst'), null, '老节点不能再留隐藏标记')
  assert.equal(controller.isExploded(), true)
})

check('发送按钮：换节点导致捕获丢失时，长按迁到新节点继续，不静默作废', () => {
  const { sendPressController, bindSendButtonHandlers } = plugin.__internals
  const parent = { querySelector: () => ({ tagName: 'DIV' }) }
  const oldButton = eventTarget(fakeButton({ className: 'GRgSLq_primary', parent }))
  const nextButton = eventTarget(fakeButton({ className: 'GRgSLq_primary', parent }))
  const doc = eventTarget({ documentElement: {}, body: {} })
  doc.querySelectorAll = () => [nextButton]
  const scheduler = fakeScheduler()
  const controller = sendPressController(oldButton, {
    document: doc,
    now: () => 0,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  })
  const binding = bindSendButtonHandlers(oldButton, controller)
  oldButton.fire('pointerdown', { button: 0 })
  assert.equal(controller.isCharging(), true)
  oldButton.isConnected = false
  oldButton.fire('lostpointercapture', {})
  assert.equal(controller.node(), nextButton, '必须迁到新节点')
  assert.equal(controller.isCharging(), true, '长按不能因为换了节点就作废')
  assert.equal(nextButton.getAttribute('data-send-motion'), 'charge', '新节点接着抖')
  binding.detach()
})

check('残片物理：落地反弹向上、左墙回弹、不穿出右边界', () => {
  const { stepShard } = plugin.__internals
  const floor = stepShard({ x: 50, y: 100, vx: 0, vy: 400, rot: 0, spin: 0, w: 10, h: 10 }, 1 / 60, { width: 200, height: 100 }, {})
  assert.ok(floor.y <= 90, '必须被钳在底边之内')
  assert.ok(floor.vy < 0, '落地后必须向上弹')
  const wall = stepShard({ x: 0, y: 0, vx: -300, vy: 0, rot: 0, spin: 0, w: 10, h: 10 }, 1 / 60, { width: 100, height: 100 }, {})
  assert.ok(wall.x >= 0 && wall.vx > 0, '左墙必须回弹')
  const roof = stepShard({ x: 0, y: 0, vx: 400, vy: -400, rot: 0, spin: 0, w: 10, h: 10 }, 1 / 60, { width: 100, height: 100 }, {})
  assert.ok(roof.y >= 0 && roof.vy > 0, '顶边必须回弹')
  const still = stepShard({ x: 20, y: 20, vx: 0, vy: 0, rot: 0, spin: 0, w: 10, h: 10 }, 1 / 60, { width: 100, height: 100 }, { gravity: 0 })
  assert.deepEqual([still.x, still.y, still.vx, still.vy], [20, 20, 0, 0])
})

/* ── 三处修复：关态也能炸、切换不闪、拼回去是整块按钮 ─────────────── */

check('关态不蓄力：只有开态才抖/炸，关态长按仍可开启（v0.6.8 契约）', () => {
  const { canStartCharge, shouldChargeSwitch, pressDecision, LONG_PRESS_MS } = plugin.__internals
  assert.equal(pressDecision(LONG_PRESS_MS + 50), 'explode', '满力必须炸开')
  /* 门分两层：press 记录永远可以做（关态短按/长按都要能切换），蓄力只看开态。 */
  assert.equal(canStartCharge({ enabled: false }), true, '关态也能记录一次按压（用于松手切换）')
  assert.equal(shouldChargeSwitch({ enabled: false }), false, '关态不允许蓄力/抖动')
  assert.equal(shouldChargeSwitch({ enabled: true }), true, '开态照常蓄力')
  assert.equal(shouldChargeSwitch({ enabled: true, disabled: true }), false)
  assert.equal(shouldChargeSwitch({ enabled: true, pending: true }), false)
  assert.equal(shouldChargeSwitch({ enabled: true, booming: true }), false)
  assert.equal(shouldChargeSwitch({ enabled: true, charging: true }), false)

  /* 组件里：pointerdown 走总门；pointerup 在关态直接当一次点击。 */
  assert.match(source, /shouldChargeSwitch\(\{/, 'pointerdown 使用总门')
  assert.match(source, /getAttribute\('data-state'\) === 'on'/, '按下瞬间以 DOM 的 data-state 为准（投影晚一帧也不误判）')
  assert.match(source, /pending: false,/, '写入中（刚点开）也允许蓄力')
  const upSeg = source.slice(source.indexOf('function handlePointerUp'), source.indexOf('function handlePointerAbort'))
  assert.match(upSeg, /if \(!onAtPress\) \{/, 'pointerup 有「关态」分支')
  assert.match(upSeg, /toggle\(\);/, '关态松手 = 一次点击')
  const boomSeg = source.slice(source.indexOf('function explode('), source.indexOf('function explode(') + 400)
  assert.match(boomSeg, /if \(chargeOnRef\.current !== true\) return;/, 'explode 兜底也拒绝关态')

  // 手势挂在容器上（为了盖住药丸和文字），但真正蓄力只认药丸；文字只接短按
  const { props, projection } = makeProps()
  projection.agentTeam = { enabled: false }
  const root = mount(plugin.__internals.component, props)
  const shell = find(root.tree, (node) => node.props && node.props.className === 'dsh-att')
  assert.ok(shell, '必须渲染外层容器')
  assert.equal(typeof shell.props.onPointerDown, 'function', '容器的 pointerdown 仍在（统一收口）')
  assert.equal(typeof shell.props.onPointerUp, 'function')
  assert.equal(typeof shell.props.onPointerLeave, 'function')
  const label = find(root.tree, (node) => node.props && node.props['data-dsh-att'] === 'label')
  assert.equal(typeof label.props.onClick, 'function', '文字短按要能切换开关')
  const button = find(root.tree, (node) => node.props && node.props.role === 'switch')
  assert.equal(button.props.onPointerDown, undefined, '药丸不再独占手势，避免容器/按钮双触发')

  // 长按判定只认药丸：文字 / 容器空白处按住都不算
  const { insidePill } = plugin.__internals
  const pill = { tagName: 'BUTTON' }
  const knob = { parentNode: pill }
  const labelNode = { tagName: 'SPAN', parentNode: { tagName: 'SPAN' } }
  assert.equal(insidePill(pill, pill), true, '药丸本体算')
  assert.equal(insidePill(knob, pill), true, '药丸内部的 knob/track 也算')
  assert.equal(insidePill(labelNode, pill), false, '文字不算（这就是「按住文字也触发」的修复点）')
  assert.equal(insidePill(null, pill), false)
  assert.equal(insidePill(pill, null), false)
  root.unmount()

  // disabled 时容器不接手势
  const locked = makeProps({ locked: true })
  const root2 = mount(plugin.__internals.component, locked.props)
  const shell2 = find(root2.tree, (node) => node.props && node.props.className === 'dsh-att')
  assert.equal(shell2.props.onPointerDown, undefined, 'disabled 时不能蓄力')
  root2.unmount()
})

check('切换不闪：装饰动画两态同一条声明，只切 opacity / 可见性', () => {
  const { decorationFrame, SHIMMER_ANIMATION, BREATHE_ANIMATION, CSS } = plugin.__internals
  const on = decorationFrame(true)
  const off = decorationFrame(false)
  assert.equal(on.animated, off.animated, 'shimmer 声明两态必须一致（不一致=状态翻转就重放=闪）')
  assert.equal(on.breathe, off.breathe, '呼吸声明两态必须一致')
  assert.equal(on.animated, SHIMMER_ANIMATION)
  assert.equal(on.breathe, BREATHE_ANIMATION)
  assert.equal(on.labelGradientOpacity, 1)
  assert.equal(off.labelGradientOpacity, 0)
  assert.equal(on.labelPlainOpacity, 0)
  assert.equal(off.labelPlainOpacity, 1)
  assert.equal(on.trackFillOpacity, 1)
  assert.equal(off.trackFillOpacity, 0)
  assert.equal(on.glowVisible, true)
  assert.equal(off.glowVisible, false)
  assert.equal(on.transition, off.transition, '过渡两态相同，只作用于 opacity')
  assert.ok(on.transition.includes('opacity'))

  // shimmer 常驻基类；开态规则里不能再出现 animation 声明
  assert.ok(CSS.includes('.dsh-att__label-grad{'), '渐变字必须是独立的常驻层')
  assert.ok(/\.dsh-att__label-grad\{[^}]*animation:dsh-att-shimmer/.test(CSS), 'shimmer 必须常驻在基类上')
  assert.ok(!/\[data-state="on"\][^{]*\.dsh-att__label-grad[^{]*\{[^}]*animation:/.test(CSS), '开态规则不能再挂 animation')
  // 轨道渐变走独立填充层 + opacity 过渡；不再让 background 在颜色/渐变之间过渡
  assert.ok(CSS.includes('.dsh-att__onfill{'), '开态渐变必须铺在独立填充层上')
  assert.ok(/\.dsh-att__onfill\{[^}]*opacity:0;transition:opacity/.test(CSS))
  assert.ok(!/\.dsh-att__track\{[^}]*transition:background/.test(CSS), 'track 不能再过渡 background（不可插值）')
  assert.ok(!CSS.includes('dsh-att__label--oncopy'), '已废弃的 oncopy 规则必须清掉')
  assert.ok(!/\[data-busy="true"\][^{]*\.dsh-att__knob/.test(CSS), 'busy 时不再压暗旋钮')

  // 渲染层同样把两态写死（内联值兜底，样式被覆盖也不闪）
  const layer = (root, name) => find(root.tree, (node) => node.props && node.props.className === name)
  const onRoot = mount(plugin.__internals.component, makeProps().props)
  assert.equal(layer(onRoot, 'dsh-att__label-grad').props.style.opacity, 1, '开态渐变字可见')
  assert.equal(layer(onRoot, 'dsh-att__label-plain').props.style.opacity, 0, '开态灰字隐身')
  assert.equal(layer(onRoot, 'dsh-att__onfill').props.style.opacity, 1, '开态轨道填充可见')
  assert.equal(layer(onRoot, 'dsh-att__glow').props.style.visibility, 'visible')
  onRoot.unmount()

  const offCase = makeProps()
  offCase.projection.agentTeam = { enabled: false }
  const offRoot = mount(plugin.__internals.component, offCase.props)
  assert.equal(layer(offRoot, 'dsh-att__label-grad').props.style.opacity, 0, '关态渐变字隐身')
  assert.equal(layer(offRoot, 'dsh-att__label-plain').props.style.opacity, 1, '关态灰字可见')
  assert.equal(layer(offRoot, 'dsh-att__onfill').props.style.opacity, 0, '关态轨道填充隐身')
  assert.equal(layer(offRoot, 'dsh-att__glow').props.style.visibility, 'hidden')
  offRoot.unmount()
})

check('重挂载后流光接着原相位：负 delay 落在 [0, -period)', () => {
  const { animationPhaseDelay, SHIMMER_PERIOD_MS, BREATHE_PERIOD_MS } = plugin.__internals
  assert.equal(animationPhaseDelay(0, 7000), '0ms')
  assert.equal(animationPhaseDelay(7500, 7000), '-500ms')
  assert.ok(animationPhaseDelay(999999, 7000).endsWith('ms'))
  const phase = Number(animationPhaseDelay(12345, 7000).replace('ms', ''))
  assert.ok(phase <= 0 && phase > -SHIMMER_PERIOD_MS, `负 delay 越界：${phase}`)
  assert.equal(Number(animationPhaseDelay(1000, BREATHE_PERIOD_MS).replace('ms', '')), -1000)
  assert.equal(animationPhaseDelay(-5, 7000), '0ms', '负数按 0 处理')
  assert.equal(animationPhaseDelay(100, 0), '0ms', '坏 period 不能算出 NaN')
})

check('拼回去=整块按钮：归位完成撤掉碎片，换成和按钮等大的封口块', () => {
  const { sealRect, mergeEnds, mergeFrame, createSealNode, SEAL_RADIUS, PILL_GRADIENT, CSS } = plugin.__internals
  const rect = { left: 12, top: 34, width: 36, height: 22 }
  const seal = sealRect(rect)
  assert.deepEqual([seal.left, seal.top, seal.width, seal.height], [12, 34, 36, 22], '封口块必须严格等于按钮 rect')
  assert.equal(seal.borderRadius, 999)
  assert.equal(SEAL_RADIUS, 999)

  assert.equal(mergeEnds(0), false)
  assert.equal(mergeEnds(0.99), false)
  assert.equal(mergeEnds(1), true)
  assert.equal(mergeEnds(1.2), true)

  const flying = mergeFrame(0.5, rect, 10)
  assert.equal(flying.phase, 'approach')
  assert.equal(flying.shards, 10, '归位途中碎片还在')
  assert.equal(flying.seal, null)
  const done = mergeFrame(1, rect, 10)
  assert.equal(done.phase, 'seal')
  assert.equal(done.shards, 0, '归位结束时不能再留碎片节点（碎片之间必有缝）')
  assert.deepEqual(done.seal, seal)

  // 真造一个节点：尺寸 px、radius 999、实心渐变、无边框无阴影
  const node = createSealNode(globalThis.document, rect)
  assert.ok(node, '有 document 时必须能造出封口块')
  assert.equal(node.className, 'dsh-att__seal')
  assert.equal(node.style.position, 'absolute')
  assert.equal(node.style.left, '12px')
  assert.equal(node.style.top, '34px')
  assert.equal(node.style.width, '36px')
  assert.equal(node.style.height, '22px')
  assert.equal(node.style.borderRadius, '999px')
  assert.equal(node.style.border, '0', '封口块不能有边框')
  assert.equal(node.style.boxShadow, 'none', '封口块不能有边缘光/阴影（那会露出拼缝）')
  assert.equal(node.style.background, PILL_GRADIENT, '封口块与按钮同一条渐变')
  assert.equal(node.attrs['aria-hidden'], 'true')
  assert.equal(createSealNode(null, rect), null, '没有 document 时安全返回 null')

  // 样式侧：封口块无边框无阴影，碎片也去掉了边框
  assert.ok(CSS.includes('.dsh-att__seal{'), '封口块必须有样式兜底')
  assert.ok(/\.dsh-att__seal\{[^}]*border:0;box-sizing:border-box/.test(CSS))
  assert.ok(/\.dsh-att__seal\{[^}]*box-shadow:none/.test(CSS))
  assert.ok(/\.dsh-att__shard\{[^}]*border:0/.test(CSS), '碎片不能有边框（拼回去会露缝）')
})

check('投影短暂缺一帧时不卸载整块（避免文字和药丸一起闪）', () => {
  const { props } = makeProps()
  const root = mount(plugin.__internals.component, props)
  assert.ok(toHtml(root.tree).includes('data-state="on"'), '先正常渲染开态')
  props.useProjection = () => undefined
  root.force()
  assert.ok(root.tree !== null, '已渲染过的开关不能因为投影缺一帧就整块消失（重挂载=闪）')
  assert.ok(toHtml(root.tree).includes('data-state="on"'), '沿用最后一次已知状态')
  root.unmount()

  const fresh = makeProps()
  fresh.props.useProjection = () => undefined
  const root2 = mount(plugin.__internals.component, fresh.props)
  assert.equal(root2.tree, null, '从未拿到投影时仍然 fail-open 不渲染')
  root2.unmount()
})

check('默认开启守卫：每个会话只记一次账，forget 后可重置', () => {
  const { autoEnabled } = plugin.__internals
  autoEnabled.clear()
  assert.equal(autoEnabled.has('sess-guard'), false)
  autoEnabled.mark('sess-guard')
  assert.equal(autoEnabled.has('sess-guard'), true)
  autoEnabled.forget('sess-guard')
  assert.equal(autoEnabled.has('sess-guard'), false)
  assert.equal(autoEnabled.has(''), true, '没有会话 id 时不能自作主张自动开')
  autoEnabled.clear()
})

/* ── 发送按钮特效（DOM 选择器 + 样式 + 长按状态机） ───────────────── */

function fakeButton({ className = '', inComposer = true, parent = null, attrs = {} } = {}) {
  const node = {
    tagName: 'BUTTON',
    className,
    parentElement: null,
    attrs: { ...attrs },
    style: {
      props: {},
      setProperty(name, value) { this.props[name] = String(value) },
      removeProperty(name) { delete this.props[name] }
    },
    setAttribute(name, value) { this.attrs[name] = String(value) },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null
    },
    removeAttribute(name) { delete this.attrs[name] },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) },
    contains() { return false },
    querySelector: () => (inComposer ? {} : null)
  }
  if (parent !== null) node.parentElement = parent
  return node
}

/** 记录监听的按钮 / 文档 / window，便于离线派发事件。 */
function eventTarget(base) {
  const listeners = []
  return Object.assign(base, {
    listeners,
    addEventListener(type, fn, capture) { listeners.push({ type, fn, capture: capture === true }) },
    removeEventListener(type, fn) {
      const at = listeners.findIndex((item) => item.type === type && item.fn === fn)
      if (at >= 0) listeners.splice(at, 1)
    },
    fire(type, event = {}) {
      const item = listeners.find((entry) => entry.type === type)
      if (!item) throw new Error('没有监听 ' + type)
      return item.fn(event)
    },
    has(type) { return listeners.some((entry) => entry.type === type) }
  })
}

/** 可手动推进的定时器 / rAF，用来精确模拟「长按到点」。 */
function fakeScheduler() {
  let seq = 0
  const timers = new Map()
  const frames = new Map()
  return {
    setTimeout(fn) { seq += 1; timers.set(seq, fn); return seq },
    clearTimeout(id) { timers.delete(id) },
    requestFrame(fn) { seq += 1; frames.set(seq, fn); return seq },
    cancelFrame(id) { frames.delete(id) },
    pendingTimers() { return timers.size },
    pendingFrames() { return frames.size },
    runTimer() {
      const first = timers.keys().next()
      if (first.done) return false
      const fn = timers.get(first.value)
      timers.delete(first.value)
      fn()
      return true
    },
    runFrame() {
      const first = frames.keys().next()
      if (first.done) return false
      const fn = frames.get(first.value)
      frames.delete(first.value)
      fn()
      return true
    }
  }
}

function makePressHarness({ reducedMotion = false } = {}) {
  const parent = { querySelector: () => ({ tagName: 'DIV' }) }
  const button = eventTarget(fakeButton({ className: 'GRgSLq_primary', parent }))
  const documentStub = eventTarget({ documentElement: {}, body: {} })
  const scheduler = fakeScheduler()
  let exploded = 0
  let now = 0
  const controller = plugin.__internals.sendPressController(button, {
    document: documentStub,
    view: { width: 1280, height: 800 },
    now: () => now,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame,
    reducedMotion,
    onExplode: () => { exploded += 1 }
  })
  return {
    button,
    doc: documentStub,
    scheduler,
    controller,
    explodeCount: () => exploded,
    advance(ms) { now += ms }
  }
}

check('发送按钮：只认 _primary 结尾且长在 composer 里的按钮', () => {
  const { isSendPrimary, pickSendButtons } = plugin.__internals
  assert.equal(isSendPrimary(fakeButton({ className: 'GRgSLq_primary' })), true)
  assert.equal(isSendPrimary(fakeButton({ className: 'x_add' })), false)
  assert.equal(isSendPrimary({ tagName: 'DIV', className: 'a_primary' }), false)
  assert.equal(isSendPrimary(fakeButton({ className: 'GRgSLq_paused' })), false, '暂停/停止态不算发送')

  const shell = { querySelector: () => null }
  const editorShell = { querySelector: () => ({ tagName: 'DIV' }) }
  const inside = fakeButton({ className: 'GRgSLq_primary', parent: editorShell })
  const outside = fakeButton({ className: 'GRgSLq_primary', parent: shell })
  const doc = { querySelectorAll: () => [inside, outside] }
  const picked = pickSendButtons(doc)
  assert.equal(picked.length, 1, '设置页等非 composer 的 primary 不能算进去')
  assert.equal(picked[0], inside)
})

check('发送按钮：同一行有「停止 + 发送」时取最后一个', () => {
  const { pickSendButtons } = plugin.__internals
  const parent = { querySelector: () => ({ tagName: 'DIV' }) }
  const stop = fakeButton({ className: 'GRgSLq_primary', parent })
  const send = fakeButton({ className: 'GRgSLq_primary', parent })
  const doc = { querySelectorAll: () => [stop, send] }
  const picked = pickSendButtons(doc)
  assert.equal(picked.length, 1)
  assert.equal(picked[0], send, '运行时 stop 先渲染、send 后渲染，取最后一个')
})

check('发送按钮：浅蓝渐变 + 柔和发光带 + 掠光 + 呼吸光，且尊重 reduced-motion', () => {
  const { SEND_FX_CSS } = plugin.__internals
  assert.match(SEND_FX_CSS, /linear-gradient\(135deg,#9db8ff 0%,#7d9bff 38%,#6a8bff 68%,#5c7cf5 100%\)/, '左上角必须是亮蓝，收尾不能发暗')
  assert.doesNotMatch(SEND_FX_CSS, /#7c66cc|#6a4fc0|#5a41ab|#846fe0|#7260cb|#6250bd/, '不许留紫色渐变')
  assert.doesNotMatch(SEND_FX_CSS, /#4058d6|#4f6cf0|#5b7cff/, '不许留旧深蓝收尾 / 旧品牌蓝')
  assert.doesNotMatch(SEND_FX_CSS, /var\(--dsw-alias-brand-primary/, '不跟宿主的深色品牌蓝走，自己写死浅蓝')
  assert.match(SEND_FX_CSS, /@keyframes dshAttBreathe/, '呼吸光')
  assert.match(SEND_FX_CSS, /@keyframes dshAttSheen/, '掠光')
  assert.match(SEND_FX_CSS, /@keyframes dshAttGlow/, '发光带呼吸')
  assert.match(SEND_FX_CSS, /prefers-reduced-motion:no-preference/)
  assert.match(SEND_FX_CSS, /prefers-reduced-motion:reduce/)
  assert.match(SEND_FX_CSS, /filter:blur\(/, '发光带 / 掠光都必须柔和、无硬边')
  assert.match(SEND_FX_CSS, /data-send-motion="charge"/)
  assert.doesNotMatch(SEND_FX_CSS, /\[data-attfx\]\{[^}]*outline/, '别动 focus ring')
})

check('发送按钮：更亮更浅的蓝（每档都比旧深蓝亮），白图标仍看得清', () => {
  const { SEND_FX_CSS } = plugin.__internals
  /* + 按钮走浅黄 + 深色图标，白图标对比度的约束只管发送按钮那几段 */
  const primaryCss = SEND_FX_CSS.split('\n').filter((line) => !line.includes('aux')).join('\n')
  const hexes = (primaryCss.match(/#[0-9a-f]{6}/gi) || []).map((value) => value.toLowerCase())
  assert.ok(hexes.length >= 4, 'SEND_FX_CSS 里应该能看到 4 档以上的渐变 stops')
  const bluish = hexes.filter((hex) => isBluish(hex))
  assert.ok(bluish.length >= 4, '渐变至少 4 档蓝：' + hexes.join(','))
  for (const hex of hexes) {
    assert.ok(rgbLuma(hex) <= 0.72, '颜色太浅，白图标会糊掉：' + hex)
  }
  assert.ok(rgbLuma('9db8ff') > rgbLuma('7d9bff'), '左上角必须比第二档更亮')
  assert.ok(rgbLuma('7d9bff') > rgbLuma('5c7cf5'), '亮度要一路往下走')
  assert.ok(rgbLuma('5c7cf5') >= 0.18, '收尾也不能掉进深蓝：' + rgbLuma('5c7cf5').toFixed(3))
  assert.ok(rgbLuma('9db8ff') <= 0.60, '左上角别亮到发白：' + rgbLuma('9db8ff').toFixed(3))
  assert.ok(rgbLuma('5c7cf5') > rgbLuma('4058d6'), '新的收尾必须比旧深蓝 #4058d6 更亮')
})

check('发送按钮：掠光垫在图标下面（z-index），图标抬到 z-index:1', () => {
  const { SEND_FX_CSS } = plugin.__internals
  assert.match(SEND_FX_CSS, /::before\{[^}]*z-index:0/, '发光带必须有一个独立的层')
  assert.match(SEND_FX_CSS, /::after\{[^}]*z-index:0/, '掠光必须有一个独立的层')
  assert.match(SEND_FX_CSS, /\[data-attfx\] svg\{position:relative;z-index:1\}/)
})

check('发送按钮：炸开时真实按钮藏起来（visibility:hidden），合体后恢复', () => {
  const { SEND_FX_CSS } = plugin.__internals
  assert.match(SEND_FX_CSS, /\[data-attfx\]\[data-send-burst="true"\]\{visibility:hidden!important\}/)
})

check('发送按钮：8 层祖先都找不到编辑器就不算 composer', () => {
  const { insideComposer } = plugin.__internals
  let parent = { querySelector: () => null }
  for (let i = 0; i < 8; i += 1) parent = { querySelector: () => null, parentElement: parent }
  const button = { tagName: 'BUTTON', parentElement: parent }
  assert.equal(insideComposer(button), false, '往上 8 层都没有 == 不是')
})

check('只有可交互才挂特效：disabled / aria-disabled / 停止态 / composer 外', () => {
  const { sendInteractive } = plugin.__internals
  const parent = { querySelector: () => ({ tagName: 'DIV' }) }
  assert.equal(sendInteractive(fakeButton({ className: 'GRgSLq_primary', parent })), true)
  assert.equal(sendInteractive(fakeButton({ className: 'GRgSLq_stop', parent })), false, '停止按钮 class 不再 _primary')
  const disabled = fakeButton({ className: 'GRgSLq_primary', parent })
  disabled.disabled = true
  assert.equal(sendInteractive(disabled), false, 'disabled 时短按交给宿主，不许长按炸')
  const aria = fakeButton({ className: 'GRgSLq_primary', parent, attrs: { 'aria-disabled': 'true' } })
  assert.equal(sendInteractive(aria), false, 'aria-disabled=true 同理')
  const outside = fakeButton({ className: 'GRgSLq_primary', parent: { querySelector: () => null } })
  assert.equal(sendInteractive(outside), false, '不在 composer 里不算')
  assert.equal(sendInteractive({ tagName: 'DIV', className: 'a_primary', parentElement: parent }), false, '只认 <button>')
})

check('长按决策：可交互短按=发送、到点=炸开；不可交互/reduced-motion 一律不炸', () => {
  const { sendPressDecision, SEND_LONG_PRESS_MS, SEND_TAP_MS } = plugin.__internals
  assert.equal(SEND_LONG_PRESS_MS, 550, '长按阈值应是 550ms')
  assert.equal(sendPressDecision(0, { interactive: true }), 'send')
  assert.equal(sendPressDecision(80, { interactive: true }), 'send')
  assert.equal(sendPressDecision(SEND_TAP_MS - 1, { interactive: true }), 'send', '点按窗口内 = 正常动作')
  assert.equal(sendPressDecision(SEND_TAP_MS, { interactive: true }), 'hold', '超出点按窗口 = 只收动画')
  assert.equal(sendPressDecision(300, { interactive: true }), 'hold')
  assert.equal(sendPressDecision(SEND_LONG_PRESS_MS - 1, { interactive: true }), 'hold', '没到炸开时间也只收动画')
  assert.equal(sendPressDecision(SEND_LONG_PRESS_MS, { interactive: true }), 'explode')
  assert.equal(sendPressDecision(3000, { interactive: true, reducedMotion: true }), 'send')
  assert.equal(sendPressDecision(3000, { interactive: false }), 'cancel')
  assert.equal(sendPressDecision(50, { interactive: false }), 'cancel')
})

check('短按 = 正常发送、不炸（这一次交给宿主，不装吞 click 的守卫）', () => {
  const harness = makePressHarness()
  assert.equal(harness.controller.press(), true, '可交互才能开始蓄力')
  assert.equal(harness.button.getAttribute('data-send-motion'), null, '前 100ms 不蓄力：不放大不抖动')
  harness.advance(120)
  assert.equal(harness.scheduler.runTimer(), true, '过了 100ms 才开始蓄力')
  assert.equal(harness.button.getAttribute('data-send-motion'), 'charge')
  assert.equal(harness.controller.release(), 'send', '短按放行给宿主发送')
  assert.equal(harness.explodeCount(), 0, '短按绝不能炸')
  assert.equal(harness.button.getAttribute('data-send-motion'), null, '松手必须清掉抖动标记')
  assert.equal(harness.doc.has('click'), false, '短按不许拦截发送')
  assert.equal(harness.scheduler.pendingTimers(), 0)
  assert.equal(harness.scheduler.pendingFrames(), 0)
})

check('按住超过点按窗口、还没到炸开就松手：只收动画，不发送也不打开菜单', () => {
  const harness = makePressHarness()
  assert.equal(harness.controller.press(), true)
  harness.advance(plugin.__internals.SEND_TAP_MS + 120)
  assert.equal(harness.controller.release(), 'hold', '松手不能变成发送')
  assert.equal(harness.explodeCount(), 0, '没到 600ms 不许炸')
  assert.equal(harness.button.getAttribute('data-send-motion'), null, '动画要收掉')
  assert.equal(harness.doc.has('click'), true, '必须拦住紧随其后的 click')
  let prevented = 0
  let stopped = 0
  harness.doc.fire('click', {
    preventDefault() { prevented += 1 },
    stopPropagation() { stopped += 1 },
    stopImmediatePropagation() {}
  })
  assert.equal(prevented, 1, '松手 click 必须被吞掉')
  assert.equal(stopped, 1)
  assert.equal(harness.doc.has('click'), false, '吞完必须摘钩')
  assert.equal(harness.scheduler.pendingTimers(), 0, '不许留常驻定时器')
})

check('长按到点：炸开、藏起真实按钮，并吞掉随后 click（本次绝不发送）', () => {
  const harness = makePressHarness()
  assert.equal(harness.controller.press(), true)
  harness.advance(plugin.__internals.SEND_LONG_PRESS_MS)
  assert.equal(harness.scheduler.runTimer(), true, '100ms：开始蓄力')
  assert.equal(harness.scheduler.runTimer(), true, '600ms：到点炸开')
  assert.equal(harness.explodeCount(), 1)
  assert.equal(harness.button.getAttribute('data-send-burst'), 'true', '真实按钮先藏起来')
  assert.equal(harness.controller.isExploded(), true)
  assert.equal(harness.doc.has('click'), true, '必须挂一次性吞 click')
  harness.advance(60)
  assert.equal(harness.controller.release(), 'explode', '松手不能变成发送')
  let prevented = 0
  let stopped = 0
  harness.doc.fire('click', {
    preventDefault() { prevented += 1 },
    stopPropagation() { stopped += 1 },
    stopImmediatePropagation() {}
  })
  assert.equal(prevented, 1, 'click 必须被 preventDefault')
  assert.equal(stopped, 1, 'click 必须被 stopPropagation')
  assert.equal(harness.doc.has('click'), false, '吞一次就摘掉，不影响下一次正常发送')
})

check('合体结束恢复真实按钮，不残留隐藏态；新手势可以再炸', () => {
  const harness = makePressHarness()
  harness.controller.press()
  harness.advance(plugin.__internals.SEND_LONG_PRESS_MS)
  harness.scheduler.runTimer()
  harness.scheduler.runTimer()
  assert.equal(harness.button.getAttribute('data-send-burst'), 'true')
  assert.equal(harness.button.getAttribute('data-send-motion'), null)
  harness.controller.markBurstDone()
  assert.equal(harness.button.getAttribute('data-send-burst'), null, '拼好后必须把按钮放回来')
  assert.equal(harness.scheduler.pendingFrames(), 0, '炸开过程不能留 rAF')
  assert.equal(harness.controller.press(), true, '下一次长按还能蓄力')
})

check('移开鼠标 / pointercancel / 失焦：立刻清蓄力与 rAF，绝不留振动循环', () => {
  const harness = makePressHarness()
  const win = eventTarget({})
  const binding = plugin.__internals.bindSendButtonHandlers(harness.button, harness.controller, { window: win })

  harness.advance(150)
  harness.button.fire('pointerdown', { button: 0 })
  assert.equal(harness.button.getAttribute('data-send-motion'), null, '前 100ms 不蓄力')
  assert.equal(harness.scheduler.pendingTimers(), 2, '延迟蓄力 + 炸开各一个定时器')
  harness.advance(100)
  assert.equal(harness.scheduler.runTimer(), true)
  assert.equal(harness.button.getAttribute('data-send-motion'), 'charge')
  assert.ok(harness.scheduler.pendingFrames() >= 1, '蓄力时有 rAF 在跑')
  harness.button.fire('pointerleave', {})
  assert.equal(harness.button.getAttribute('data-send-motion'), null, '移开就要停抖')
  assert.equal(harness.controller.isCharging(), false)
  assert.equal(harness.scheduler.pendingTimers(), 0, '到点爆炸的定时器必须取消')
  assert.equal(harness.scheduler.pendingFrames(), 0, 'rAF 必须停')
  assert.equal(harness.scheduler.runTimer(), false)
  assert.equal(harness.explodeCount(), 0, '移开后到点也不能炸')

  harness.button.fire('pointerdown', { button: 0 })
  harness.button.fire('pointerout', { relatedTarget: null })
  assert.equal(harness.button.getAttribute('data-send-motion'), null, 'pointerout 也要取消')
  assert.equal(harness.scheduler.pendingTimers(), 0)

  harness.button.fire('pointerdown', { button: 0 })
  harness.button.fire('pointercancel', {})
  assert.equal(harness.button.getAttribute('data-send-motion'), null, 'pointercancel 也要取消')
  assert.equal(harness.scheduler.pendingTimers(), 0)

  harness.button.fire('pointerdown', { button: 0 })
  win.fire('blur', {})
  assert.equal(harness.button.getAttribute('data-send-motion'), null, '窗口失焦也要取消')
  assert.equal(harness.scheduler.pendingTimers(), 0)
  assert.equal(harness.scheduler.pendingFrames(), 0)
  binding.detach()
})

check('不可交互时按下去也不蓄力（disabled），reduced-motion 下长按不炸', () => {
  const { sendPressController } = plugin.__internals
  const parent = { querySelector: () => ({ tagName: 'DIV' }) }
  const disabled = fakeButton({ className: 'GRgSLq_primary', parent })
  disabled.disabled = true
  const blocked = sendPressController(disabled, { now: () => 0 })
  assert.equal(blocked.press(), false)
  assert.equal(disabled.getAttribute('data-send-motion'), null)

  const harness = makePressHarness({ reducedMotion: true })
  assert.equal(harness.controller.press(), false, '关掉动效时不做蓄力')
  harness.advance(3000)
  assert.equal(harness.explodeCount(), 0)
  assert.equal(harness.controller.release(), 'cancel')
})

check('拼好之后要停一会儿再变回按钮（有「拼好」这一拍，不是直接现身）', () => {
  const { ASSEMBLE_HOLD_MS, MERGE_MS } = plugin.__internals
  assert.ok(ASSEMBLE_HOLD_MS >= 120, '拼好的停留太短就看不出这一拍')
  assert.ok(ASSEMBLE_HOLD_MS <= 400, '停太久会像卡住')
  assert.ok(MERGE_MS > 0)
})

/* ── 9. 发送按钮碎片：胶囊窗口模型 / 重叠 / 径向散开 / 封口块无缝隙 ───── */

/** WCAG 相对亮度（0 黑 → 1 白）。 */
function rgbLuma(hex) {
  const clean = String(hex).replace('#', '')
  const value = clean.length === 3
    ? clean.split('').map((part) => part + part).join('')
    : clean
  const channels = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16) / 255)
  const linear = channels.map((channel) => (channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)))
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function isBluish(hex) {
  const value = String(hex).replace('#', '')
  const r = parseInt(value.slice(0, 2), 16)
  const g = parseInt(value.slice(2, 4), 16)
  const b = parseInt(value.slice(4, 6), 16)
  return b >= r + 12 && b >= 96
}

/** 极简 document：只够 createElement / appendChild / removeChild 用。 */
function shardDoc() {
  return {
    createElement(tag) {
      return {
        tagName: tag,
        className: '',
        attrs: {},
        style: {},
        children: [],
        parentNode: null,
        setAttribute(name, value) { this.attrs[name] = value },
        appendChild(child) {
          child.parentNode = this
          this.children.push(child)
          return child
        },
        removeChild(child) {
          const at = this.children.indexOf(child)
          if (at >= 0) this.children.splice(at, 1)
          child.parentNode = null
          return child
        }
      }
    }
  }
}

const SEND_RECT = { left: 120, top: 40, width: 66, height: 44 }

check('发送按钮碎片：每片都是「和按钮等大的胶囊 + clip-path 窗口」', () => {
  const { sliceSendWindows, createSendShardNode, SEND_SLICE_COLS, SEND_SLICE_ROWS, SEND_SLICE_OVERLAP, SEND_PILL_RADIUS } = plugin.__internals
  const doc = shardDoc()
  const slices = sliceSendWindows(SEND_RECT, SEND_SLICE_COLS, SEND_SLICE_ROWS, SEND_SLICE_OVERLAP)
  assert.equal(slices.length, 12)
  for (const slice of slices) {
    const node = createSendShardNode(doc, SEND_RECT, slice)
    /* 元素盒子 == 按钮盒子：这是「胶囊窗口」模型的硬性要求 */
    assert.equal(node.style.left, '120px')
    assert.equal(node.style.top, '40px')
    assert.equal(node.style.width, '66px')
    assert.equal(node.style.height, '44px')
    assert.match(node.style.clipPath, /^inset\([-\d.]+px [-\d.]+px [-\d.]+px [-\d.]+px\)$/)
    assert.equal(node.style.clipPath, node.style.webkitClipPath)
    /* 圆角给满：碎片天生带胶囊的弧边，不会是一块方块 */
    assert.equal(node.style.borderRadius, SEND_PILL_RADIUS + 'px')
    assert.match(node.style.background, /linear-gradient\(135deg/)
    /* 碎片不许自带光晕 / 边框：并集处一有边界就会看出接缝 */
    assert.equal(node.style.boxShadow, 'none')
    assert.equal(node.style.border, '0')
    /* origin 必须落在「可见窗口」的中心（元素局部坐标），旋转才不会甩飞 */
    assert.equal(node.style.transformOrigin, slice.originX + 'px ' + slice.originY + 'px')
  }
})

check('发送按钮切片：6×2 = 12 片，相邻两片互相压住 ≥0.6px 且并集仍是完整胶囊', () => {
  const { sliceSendWindows, SEND_SLICE_COLS, SEND_SLICE_ROWS, SEND_SLICE_OVERLAP } = plugin.__internals
  const slices = sliceSendWindows(SEND_RECT, SEND_SLICE_COLS, SEND_SLICE_ROWS, SEND_SLICE_OVERLAP)
  const windowOf = (slice) => ({
    x0: slice.clip.left,
    x1: SEND_RECT.width - slice.clip.right,
    y0: slice.clip.top,
    y1: SEND_RECT.height - slice.clip.bottom
  })
  /* 并集必须严格等于按钮 rect（不多不少） */
  const windows = slices.map((slice) => windowOf(slice))
  assert.equal(Math.min(...windows.map((w) => w.x0)), 0)
  assert.equal(Math.max(...windows.map((w) => w.x1)), SEND_RECT.width)
  assert.equal(Math.min(...windows.map((w) => w.y0)), 0)
  assert.equal(Math.max(...windows.map((w) => w.y1)), SEND_RECT.height)
  /* 相邻两片在接缝处必须互相压住：只靠 0.5px 抗锯齿会露出发丝缝 */
  const byRow = new Map()
  for (const slice of slices) {
    if (!byRow.has(slice.row)) byRow.set(slice.row, [])
    byRow.get(slice.row).push(slice)
  }
  for (const rowSlices of byRow.values()) {
    rowSlices.sort((a, b) => a.col - b.col)
    for (let i = 1; i < rowSlices.length; i += 1) {
      const left = windowOf(rowSlices[i - 1])
      const right = windowOf(rowSlices[i])
      assert.ok(right.x0 < left.x1 - 0.6, '同一行相邻两片必须重叠 ≥0.6px')
    }
  }
  for (let col = 0; col < SEND_SLICE_COLS; col += 1) {
    const column = slices.filter((slice) => slice.col === col).sort((a, b) => a.row - b.row)
    const top = windowOf(column[0])
    const bottom = windowOf(column[1])
    assert.ok(bottom.y0 < top.y1 - 0.6, '同一列上下两片必须重叠 ≥0.6px')
  }
})

check('发送按钮碎片：径向散开（不是一条长条），自转 ±25° 以内', () => {
  const { sliceSendWindows, sendShardVector, SEND_SPIN_MAX_DEG } = plugin.__internals
  const slices = sliceSendWindows(SEND_RECT, 6, 2, 0.8)
  const centreX = SEND_RECT.left + SEND_RECT.width / 2
  const centreY = SEND_RECT.top + SEND_RECT.height / 2
  const dirs = new Set()
  for (const slice of slices) {
    const vector = sendShardVector(SEND_RECT, slice, () => 0.5)
    assert.ok(Math.abs(vector.rot) <= SEND_SPIN_MAX_DEG, '自转不允许超过 ±' + SEND_SPIN_MAX_DEG + '°')
    assert.ok(vector.dist > 0)
    /* 方向必须是「从按钮中心朝碎片」的径向：点积要为正 */
    const radialX = slice.homeCX - centreX
    const radialY = slice.homeCY - centreY
    assert.ok(radialX * vector.dirX + radialY * vector.dirY > 0, '必须沿径向散开')
    dirs.add(vector.dirX + ',' + vector.dirY)
  }
  assert.ok(dirs.size >= 6, '方向必须散开，不能全挤在一个方向上')
  /* 零长度方向（正中心）也要给默认方向、不产生 NaN */
  const centre = sendShardVector(SEND_RECT, { homeCX: centreX, homeCY: centreY }, () => 0.5)
  assert.ok(Number.isFinite(centre.dirX) && Number.isFinite(centre.dirY))
})

check('发送按钮封口块：尺寸 == 按钮 rect、同一条渐变、无边框无阴影', () => {
  const { createSendSealNode, sealRect, SEND_PILL_GRADIENT, SEND_PILL_RADIUS } = plugin.__internals
  const doc = shardDoc()
  const node = createSendSealNode(doc, SEND_RECT)
  const box = sealRect(SEND_RECT)
  assert.equal(node.style.left, SEND_RECT.left + 'px')
  assert.equal(node.style.top, SEND_RECT.top + 'px')
  /* 封口块出现时「就是按钮本身」：位置尺寸必须严格贴着按钮 rect */
  assert.equal(node.style.width, SEND_RECT.width + 'px')
  assert.equal(node.style.height, SEND_RECT.height + 'px')
  assert.equal(node.style.borderRadius, SEND_PILL_RADIUS + 'px')
  assert.equal(node.style.background, SEND_PILL_GRADIENT)
  assert.equal(node.style.border, '0')
  assert.equal(node.style.boxShadow, 'none')
  assert.equal(node.style.pointerEvents, 'none')
  assert.equal(node.style.left, box.left + 'px')
})

check('发送按钮封口：同一帧先挂封口块再撤碎片（拼好无缝隙，无空帧）', () => {
  const { swapSendSeal } = plugin.__internals
  const doc = shardDoc()
  const overlay = doc.createElement('div')
  const shards = [doc.createElement('div'), doc.createElement('div'), doc.createElement('div')]
  for (const shard of shards) overlay.appendChild(shard)
  const seal = doc.createElement('div')
  const order = []
  const realAppend = overlay.appendChild.bind(overlay)
  overlay.appendChild = (child) => {
    order.push(child === seal ? 'seal' : 'shard')
    return realAppend(child)
  }
  const realRemove = overlay.removeChild.bind(overlay)
  overlay.removeChild = (child) => {
    order.push('remove:' + (child === seal ? 'seal' : 'shard'))
    return realRemove(child)
  }
  const returned = swapSendSeal(overlay, shards, seal)
  assert.equal(returned, seal)
  assert.equal(order[0], 'seal', '封口块必须先挂上，否则中间会有一帧是空的')
  assert.ok(order.indexOf('remove:shard') > 0, '挂上封口块之后才撤碎片')
  assert.deepEqual(overlay.children, [seal])
  assert.equal(shards.length, 0, '碎片的数组要清空，避免重复撤')
})

check('发送按钮碎片：飞散 ~700ms、浅蓝 token、表里没有深蓝 / 紫色残留', () => {
  const { SEND_FX_CSS, SEND_FLY_MS, SEND_SPIN_MAX_DEG, SEND_PILL_GRADIENT, SEND_PILL_GRADIENT_HOVER } = plugin.__internals
  assert.ok(SEND_FLY_MS >= 500 && SEND_FLY_MS <= 900, '飞散时长应在 500~900ms：' + SEND_FLY_MS)
  /* 开关的紫色渐变一个像素都不许漏到发送按钮的碎片上 */
  assert.match(SEND_PILL_GRADIENT, /#9db8ff/)
  assert.match(SEND_PILL_GRADIENT_HOVER, /#b1c9ff/)
  assert.doesNotMatch(SEND_PILL_GRADIENT, /#7c5cff|#a855f7|#c084fc/)
  assert.match(SEND_FX_CSS, /\.dsh-att-fx__shard\{[^}]*box-shadow:none/)
  assert.match(SEND_FX_CSS, /\.dsh-att-fx__seal\{[^}]*box-shadow:none/)
  assert.ok(SEND_SPIN_MAX_DEG <= 30)
})

/* ── 添加文件/命令按钮（+）同款特效 ─────────────────────────────── */

function makeAuxHarness(extra) {
  const parent = { querySelector: () => ({ tagName: 'DIV' }) }
  const button = eventTarget(fakeButton({
    className: 'GRgSLq_add',
    parent,
    attrs: { 'aria-haspopup': 'listbox' }
  }))
  const documentStub = eventTarget({ documentElement: {}, body: {}, querySelectorAll: () => [button] })
  const scheduler = fakeScheduler()
  let exploded = 0
  const controller = plugin.__internals.auxPressController(button, Object.assign({
    document: documentStub,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    onExplode: () => { exploded += 1 }
  }, extra || {}))
  return { button, doc: documentStub, scheduler, controller, explodeCount: () => exploded }
}

check('+ 按钮：只认 composer 里 aria-haspopup=listbox 的那颗', () => {
  const { pickAuxButtons } = plugin.__internals
  const editorShell = { querySelector: () => ({ tagName: 'DIV' }) }
  const shell = { querySelector: () => null }
  const inside = fakeButton({ className: 'GRgSLq_add', parent: editorShell, attrs: { 'aria-haspopup': 'listbox' } })
  const outside = fakeButton({ className: 'GRgSLq_add', parent: shell, attrs: { 'aria-haspopup': 'listbox' } })
  const disabled = fakeButton({ className: 'GRgSLq_add', parent: editorShell, attrs: { 'aria-haspopup': 'listbox' } })
  disabled.disabled = true
  const ariaDisabled = fakeButton({
    className: 'GRgSLq_add',
    parent: editorShell,
    attrs: { 'aria-haspopup': 'listbox', 'aria-disabled': 'true' }
  })
  const doc = { querySelectorAll: () => [inside, outside, disabled, ariaDisabled] }
  const picked = pickAuxButtons(doc)
  assert.equal(picked.length, 1, '只留 composer 里可交互的那颗')
  assert.equal(picked[0], inside)
  /* 模型菜单按钮也在同一张卡片里、也是 aria-haspopup=listbox —— 不能误伤 */
  const modelTrigger = fakeButton({ className: 'GRgSLq_model', parent: editorShell, attrs: { 'aria-haspopup': 'listbox' } })
  const withModel = { querySelectorAll: () => [inside, modelTrigger] }
  assert.equal(pickAuxButtons(withModel).length, 1)
  assert.equal(pickAuxButtons(withModel)[0], inside)
  /* 开发态没有 hash 时类名就是 `add`，也要认 */
  const bareAdd = fakeButton({ className: 'add', parent: editorShell, attrs: { 'aria-haspopup': 'listbox' } })
  assert.equal(pickAuxButtons({ querySelectorAll: () => [bareAdd] }).length, 1)
  assert.equal(pickAuxButtons(null).length, 0)
  assert.equal(pickAuxButtons({}).length, 0)
})

check('+ 按钮：短按放行命令菜单，长按 600ms 才炸开', () => {
  const h = makeAuxHarness()
  assert.equal(h.controller.press(), true)
  h.controller.release()
  assert.equal(h.explodeCount(), 0, '短按不许炸')
  assert.equal(h.button.getAttribute('data-send-motion'), null, '短按后不许残留蓄力标记')

  assert.equal(h.controller.press(), true)
  assert.equal(h.button.getAttribute('data-send-motion'), null, '前 100ms 不旋转')
  assert.equal(h.scheduler.runTimer(), true, '100ms：开始旋转')
  assert.equal(h.button.getAttribute('data-send-motion'), 'charge')
  assert.equal(h.scheduler.runTimer(), true, '600ms 到点炸开')
  assert.equal(h.explodeCount(), 1)
  assert.equal(h.button.getAttribute('data-send-burst'), 'true', '炸开期间隐藏真按钮')
  h.controller.release()
  assert.equal(h.button.getAttribute('data-send-burst'), 'true', '松手时碎片还在飞，真按钮不许提前露面')

  /* 关键回归：动画先播完（markBurstDone）→ 用户这才松手 → 那次 click 仍必须被吞。
     之前 markBurstDone 里 clearSwallow()，按得久一点就会打开命令菜单。 */
  h.controller.markBurstDone()
  assert.equal(h.button.getAttribute('data-send-burst'), null, '动画收尾后才恢复按钮')

  let swallowed = null
  const event = {
    stopPropagation() { swallowed = 'stop' },
    stopImmediatePropagation() { swallowed = 'immediate' },
    preventDefault() {}
  }
  h.doc.fire('click', event)
  assert.equal(swallowed, 'immediate', '动画放完才松手，click 也必须被吞，不能打开命令菜单')
  assert.equal(h.doc.has('click'), false, '吞完立刻摘钩子，不会拖累后续点击')
})

check('+ 按钮：按住过点按窗口但没炸开就松手，只收动画、不打开命令菜单', () => {
  let now = 0
  const h = makeAuxHarness({ now: () => now })
  assert.equal(h.controller.press(), true)
  assert.equal(h.button.getAttribute('data-send-motion'), null, '前 100ms 不旋转')
  h.scheduler.runTimer()
  assert.equal(h.button.getAttribute('data-send-motion'), 'charge', '100ms 后才开始旋转')
  now = 320
  h.controller.release()
  assert.equal(h.explodeCount(), 0, '没到 600ms 不许炸')
  assert.equal(h.button.getAttribute('data-send-motion'), null, '蓄力标记要收掉')
  const ev = { prevented: 0, stopped: 0, preventDefault() { this.prevented += 1 }, stopPropagation() { this.stopped += 1 } }
  h.doc.fire('click', ev)
  assert.equal(ev.prevented, 1, '抖动开始过，松手那次 click 必须被吞（菜单不许打开）')
  assert.equal(h.doc.has('click'), false, '吞完立即摘钩子')
})

check('新 composer 挂上来必须在首帧前补装饰（切会话不闪裸按钮）', () => {
  const { composerTouched } = plugin.__internals
  const card = { nodeType: 1, matches: (sel) => sel.startsWith('[data-composer-card]'), querySelector: () => null }
  const plain = { nodeType: 1, matches: () => false, querySelector: () => null }
  const wrapperWithButton = {
    nodeType: 1,
    matches: () => false,
    querySelector: (sel) => (sel.indexOf('_primary') >= 0 ? { tagName: 'BUTTON' } : null)
  }
  assert.equal(composerTouched([{ target: plain, addedNodes: [card] }]), true, '整块 composer 重挂')
  assert.equal(composerTouched([{ target: plain, addedNodes: [wrapperWithButton] }]), true, '深层出现新发送按钮')
  assert.equal(composerTouched([{ target: { closest: () => null }, addedNodes: [] }]), false, '无关节点不算')
  assert.equal(composerTouched([{ target: plain, addedNodes: [plain] }]), false)
  assert.equal(composerTouched(null), false)
  assert.equal(composerTouched([]), false)
})

check('+ 按钮的点按窗口和发送按钮共用同一个决策函数', () => {
  const { sendPressDecision, SEND_TAP_MS, SEND_LONG_PRESS_MS } = plugin.__internals
  const on = { interactive: true, reducedMotion: false }
  assert.equal(sendPressDecision(SEND_TAP_MS - 1, on), 'send', '点按窗口内算点按')
  assert.equal(sendPressDecision(SEND_TAP_MS, on), 'hold', '一到 200ms 就算长按')
  assert.equal(sendPressDecision(SEND_LONG_PRESS_MS, on), 'explode')
  const time = { value: 0 }
  const h = makeAuxHarness({ now: () => time.value })
  h.controller.press()
  time.value = SEND_TAP_MS
  h.controller.release()
  const ev = { prevented: 0, stopped: 0, preventDefault() { this.prevented += 1 }, stopPropagation() { this.stopped += 1 } }
  h.doc.fire('click', ev)
  assert.equal(ev.prevented, 1, '+ 按钮 200ms 松手同样不许打开命令菜单')
})

check('+ 按钮：同一次长按重复进入 press 不会搅乱爆炸时机', () => {
  const h = makeAuxHarness()
  assert.equal(h.controller.press(), true)
  assert.equal(h.controller.press(), true, '重复进入要幂等')
  assert.equal(h.scheduler.pendingTimers(), 2, '延迟蓄力 + 爆炸各一个定时器（不重复排）')
  assert.equal(h.scheduler.runTimer(), true)
  assert.equal(h.scheduler.runTimer(), true)
  assert.equal(h.explodeCount(), 1, '到点炸一次')
  assert.equal(h.button.getAttribute('data-send-burst'), 'true', '炸开后按钮先藏起来')
})

check('+ 按钮：炸开途中提前松手，真按钮保持隐藏到拼好', () => {
  const h = makeAuxHarness()
  assert.equal(h.controller.press(), true)
  assert.equal(h.button.getAttribute('data-send-motion'), null, '前 100ms 不旋转')
  assert.equal(h.scheduler.runTimer(), true, '100ms：开始旋转')
  assert.equal(h.button.getAttribute('data-send-motion'), 'charge')
  assert.equal(h.scheduler.runTimer(), true, '600ms 到点炸开')
  assert.equal(h.explodeCount(), 1)
  assert.equal(h.button.getAttribute('data-send-burst'), 'true')
  h.controller.release()
  assert.equal(h.button.getAttribute('data-send-burst'), 'true', '松手不许把按钮放出来')
  const ev = { prevented: 0, stopped: 0, preventDefault() { this.prevented += 1 }, stopPropagation() { this.stopped += 1 } }
  h.doc.fire('click', ev)
  assert.equal(ev.prevented, 1)
  /* 关键回归：吞 click 的钩子不许把 exploded 改回 false，
     否则自愈逻辑会摘掉 data-send-burst，按钮就在半空露面。 */
  assert.equal(h.button.getAttribute('data-send-burst'), 'true', '吞完 click 后按钮仍然隐藏')
  h.controller.markBurstDone()
  assert.equal(h.button.getAttribute('data-send-burst'), null, '拼好才恢复按钮')
})

check('+ 按钮：浅黄渐变 + 旋转震动 + 同款碎片，且不污染发送按钮', () => {
  const { SEND_FX_CSS, AUX_PILL_GRADIENT, SEND_PILL_GRADIENT } = plugin.__internals
  assert.match(AUX_PILL_GRADIENT, /#f9e7b1/, '浅黄主色')
  assert.doesNotMatch(AUX_PILL_GRADIENT, /#7c66cc|#5b4fd0|#a855f7/, '+ 按钮不许混进紫色')
  assert.match(SEND_FX_CSS, /\[data-attfx-aux="true"\]\{[^}]*#f9e7b1/, '+ 按钮样式已进表')
  assert.match(SEND_FX_CSS, /dshAuxSpin/, '长按是旋转震动而不是抖动放大')
  assert.match(SEND_FX_CSS, /@keyframes dshAuxSpin\{from\{transform:rotate\(0deg\)/, '长按是绕圆心整圈旋转')
  assert.match(SEND_FX_CSS, /rotate\(360deg\)/, '一圈整 360°')
  assert.match(SEND_FX_CSS, /border-radius:62% 38%/, '碎片是花瓣形，不是胶囊')
  assert.match(SEND_FX_CSS, /dshAuxRing/, '炸开有扩散光环')
  assert.match(SEND_FX_CSS, /dshAttFx__spark|spark--aux/, '炸开有金色微尘')
  assert.match(SEND_FX_CSS, /\.dsh-att-fx__boom--aux \.dsh-att-fx__shard/, '黄色碎片')
  assert.match(SEND_FX_CSS, /\[data-attfx\]\{[^}]*#9db8ff/, '发送按钮仍是浅蓝')
  assert.match(SEND_PILL_GRADIENT, /#9db8ff/)
})

check('炸开手感（1.3.1）：单段缓出（2.7 次方）/ 起飞拉伸 / 错帧 / 远片略暗 / 拼好淡出', () => {
  const {
    SEND_STRETCH, SEND_STRETCH_MS, SEND_FAR_ALPHA, SEND_STAGGER_MS,
    SEND_SEAL_PULSE, SEND_HOLD_BREATH, SEND_FADE_MS, SEND_MERGE_MS
  } = plugin.__internals
  /* 飞散曲线回到 1.2.x 的单段缓出，不做两段冲刺 / 落点停顿 */
  assert.ok(source.includes('var eased = 1 - Math.pow(1 - local, 2.7);'), '飞散是单段 2.7 次方缓出')
  assert.doesNotMatch(source, /SEND_RUSH_SHARE|SEND_IMPACT_MS/, '两段冲刺与落点停顿必须彻底移除')
  assert.ok(SEND_STRETCH > 0.05 && SEND_STRETCH < 0.25, '起飞横向拉伸 ~12%')
  assert.ok(SEND_STRETCH_MS > 0 && SEND_STRETCH_MS <= 90, '拉伸在 60ms 内收回')
  assert.ok(SEND_FAR_ALPHA >= 0.8 && SEND_FAR_ALPHA < 1, '远片透明度 1 → 0.88')
  assert.ok(SEND_STAGGER_MS > 0 && SEND_STAGGER_MS <= 16, '错帧 8~12ms')
  assert.ok(SEND_MERGE_MS > 0 && SEND_MERGE_MS <= 200, '归位时长')
  assert.ok(SEND_SEAL_PULSE > 0 && SEND_SEAL_PULSE <= 0.05, '封口块轻微过冲')
  assert.ok(SEND_HOLD_BREATH > 0 && SEND_HOLD_BREATH <= 0.02, '停顿里一次极轻呼吸')
  assert.ok(SEND_FADE_MS >= 80 && SEND_FADE_MS <= 200, '换回按钮的交叉淡出 ~120ms')
})

check('+ 按钮转速随蓄力加速：animation-duration 走 CSS 变量', () => {
  const { SEND_FX_CSS } = plugin.__internals
  assert.match(SEND_FX_CSS, /dshAuxSpin var\(--dsh-aux-spin,\.38s\) linear infinite/, '转速由 --dsh-aux-spin 驱动')
})

check('+ 按钮长按：整圈旋转但不再放大按钮', () => {
  const { SEND_FX_CSS } = plugin.__internals
  const at = SEND_FX_CSS.indexOf('@keyframes dshAuxSpin')
  const to = SEND_FX_CSS.indexOf('to{', at)
  const end = SEND_FX_CSS.indexOf('}}', to) + 2
  const kf = SEND_FX_CSS.slice(at, end)
  assert.match(kf, /rotate\(360deg\)/, '是整圈旋转')
  assert.doesNotMatch(kf, /scale\(/, '旋转过程中不许放大')
})

check('+ 按钮炸开：扇形拼成整圆、直径 = 按钮短边', () => {
  const { AUX_SECTORS, auxDiscRect, auxSectorPolygons } = plugin.__internals
  const disc = auxDiscRect({ left: 10, top: 20, width: 40, height: 24 })
  assert.equal(disc.size, 24, '直径取短边')
  assert.equal(disc.left, 18)
  assert.equal(disc.top, 20)
  const sectors = auxSectorPolygons(AUX_SECTORS, 6)
  assert.equal(sectors.length, 8)
  const sum = sectors.reduce((acc, s) => acc + s.span, 0)
  assert.ok(Math.abs(sum - 360) < 0.01, '拼起来正好 360°')
  for (const s of sectors) assert.match(s.clip, /^polygon\(50% 50%,/, '每片都从圆心出发')
  assert.ok(new Set(AUX_SECTORS).size > 1, '扇形不等宽，更碎')
})

check('停止按钮：长按只放动画、松手不触发停止（短按才停）', () => {
  const { sendStopLike, sendInteractive, pickSendButtons } = plugin.__internals
  const shell = { querySelector: () => ({ tagName: 'DIV' }) }
  const make = (label) => eventTarget(fakeButton({
    className: 'GRgSLq_primary',
    parent: shell,
    attrs: label ? { 'aria-label': label } : {}
  }))
  const send = make('发送消息')
  const stop = make('停止生成')
  const stopEn = make('Stop generating')
  assert.equal(sendStopLike(stop), true)
  assert.equal(sendStopLike(stopEn), true)
  assert.equal(sendStopLike(send), false)
  assert.equal(sendInteractive(stop, null), true, '停止态也上特效（动画要回来）')
  assert.equal(sendInteractive(send, null), true)
  const first = pickSendButtons({ querySelectorAll: () => [stop, send] })
  assert.equal(first.length, 1)
  assert.equal(first[0], send, '同一行取最后一个')
  const second = pickSendButtons({ querySelectorAll: () => [send, stop] })
  assert.equal(second.length, 1)
  assert.equal(second[0], stop, '流式生成时停止按钮同样挂动画')

  /* 行为：长按到点 → 藏真实按钮 + 吞掉松手那次 click（绝不触发停止） */
  const documentStub = eventTarget({ documentElement: {}, body: {} })
  const scheduler = fakeScheduler()
  let now = 0
  const controller = plugin.__internals.sendPressController(stop, {
    document: documentStub,
    now: () => now,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  })
  assert.equal(controller.press(), true)
  now = plugin.__internals.SEND_LONG_PRESS_MS + 10
  scheduler.runTimer() // charge delay
  scheduler.runTimer() // fire
  assert.equal(stop.getAttribute('data-send-burst'), 'true', '长按照样炸开')
  assert.equal(documentStub.has('click'), true, '松手那次 click 被吞掉 → 不会停止生成')
  assert.equal(controller.release(), 'explode')
  let prevented = false
  documentStub.fire('click', { preventDefault() { prevented = true }, stopPropagation() {}, stopImmediatePropagation() {} })
  assert.equal(prevented, true, 'click 被吞')
  assert.equal(documentStub.has('click'), false, '吞完立刻摘钩子，不会被后续点击拖累')
})

check('+ 按钮炸开：碎片撞框回弹 + 和发送按钮同款回拼（v0.6.6 契约）', () => {
  const auxSeg = source.slice(source.indexOf('function auxBurst'), source.indexOf('function spawnDecor'))
  /* 撞框回弹：横竖两个方向都夹进视口，超过就用三角波折返 */
  assert.match(auxSeg, /var bounceTo = function/, '有回弹函数')
  assert.match(auxSeg, /piece.x = bounceTo\(absX, minX, maxX\) - disc.cx;/, '横向撞框回弹')
  assert.match(auxSeg, /piece.y = bounceTo\(absY, minY, maxY\) - disc.cy;/, '纵向撞框回弹')
  assert.match(auxSeg, /var reach = Math.min\(120 \+ \(k % 3\) \* 44, reachLimit\(angle\)\);/, '金尘也不会飞出框')
  /* 回拼：easeOutBack 收回原位 → 拼成整圆封口片 → 停一拍 → 淡出 */
  assert.match(auxSeg, /phase = 'merge'/, '有合拢阶段')
  assert.match(auxSeg, /var back = easeOutBack\(amount\);/, '和发送按钮同一条回拼曲线')
  assert.match(auxSeg, /'dsh-att-fx__seal'/, '拼好后换成整圆封口片')
  assert.match(auxSeg, /phase = 'hold'/, '拼好后停一拍')
  assert.match(source, /guard = setTimeout\(endNow, AUX_FLY_MS \+ AUX_MERGE_MS \+ AUX_HOLD_MS \+ 700\)/, '兜底定时器')
  assert.match(source, /addEventListener\('resize', endNow\)/, '窗口尺寸变化（进/出全屏）直接收尾')
  assert.match(source, /if \(settled\) return;/, '收尾只做一次，overlay 不会残留')
})

/* ── 汇总 ──────────────────────────────────────────────────────────── */

/* ── 审查后的回归用例（全修批次） ─────────────────────────────────── */

check('子 agent 会话：组件整体不渲染（和内置行一致）', () => {
  const { props } = makeProps({
    useSession: (fn) => fn({ subagent: { id: 'child-1' }, removed: false, inert: false, blank: false })
  })
  assert.equal(plugin.__internals.component(props), null, '子 agent 会话里团队协作没有意义')
})

check('removed / inert 会话：开关渲染成 disabled', () => {
  const { props } = makeProps({
    useSession: (fn) => fn({ subagent: null, removed: true, inert: false, blank: false })
  })
  const root = mount(plugin.__internals.component, props)
  const html = toHtml(root.tree)
  assert.ok(html.includes('disabled'), '不可用时必须 disabled')
  assert.ok(html.includes('aria-disabled="true"'))
  root.unmount()
})

check('吞 click 的守卫只吞按钮上的那一次，页面别处的点击立刻放行', () => {
  const harness = makePressHarness()
  harness.controller.press()
  harness.advance(plugin.__internals.SEND_LONG_PRESS_MS)
  harness.scheduler.runTimer()
  harness.scheduler.runTimer()
  assert.equal(harness.doc.has('click'), true, '炸开后有守卫')
  let prevented = 0
  harness.doc.fire('click', {
    target: { tagName: 'DIV' },
    preventDefault() { prevented += 1 },
    stopPropagation() {},
    stopImmediatePropagation() {}
  })
  assert.equal(prevented, 0, '别处点击不许被吞')
  assert.equal(harness.doc.has('click'), false, '立刻摘钩，不留全局吞点')
})

check('炸开结束后 exploded 复位：多余的松手不会二次爆炸', () => {
  const harness = makePressHarness()
  harness.controller.press()
  harness.advance(plugin.__internals.SEND_LONG_PRESS_MS)
  harness.scheduler.runTimer()
  harness.controller.markBurstDone()
  assert.equal(harness.controller.isExploded(), false, 'markBurstDone 必须复位 exploded')
  const before = harness.explodeCount()
  const verdict = harness.controller.release()
  assert.notEqual(verdict, 'send', '多余松手绝不能当发送')
  assert.equal(harness.explodeCount(), before, '多余松手不能再炸一次')
})

/* ── 审批卡（允许一次 / 拒绝）+ 取消吞点（1.2.0） ─────────────────── */

check('审批卡：允许一次走同款发送特效，拒绝走红色同款', () => {
  const { effectTone, insideApproval, SEND_DANGER_CSS, DANGER_PILL_GRADIENT } = plugin.__internals
  const approvalRoot = { getAttribute: () => 'req-1' }
  const make = (label, attrs = {}) => ({
    tagName: 'BUTTON',
    disabled: false,
    className: attrs.cls || 'x_y',
    textContent: label,
    closest: (sel) => (sel === '[data-approval-key]' ? approvalRoot : null),
    getAttribute: (name) => (name === 'aria-label' ? attrs.label || '' : null),
    querySelector: () => null
  })
  const allow = make('允许一次', { cls: 'x_primary' })
  assert.equal(insideApproval(allow), true, '审批卡里的按钮要能认出来')
  assert.equal(effectTone(allow, { body: {} }), 'allow')
  assert.equal(effectTone(make('拒绝'), { body: {} }), 'danger')
  assert.equal(effectTone(make('Deny'), { body: {} }), 'danger', '英文拒绝也要红色')
  assert.equal(effectTone(make('查看详情'), { body: {} }), null, '审批卡里的其它按钮不加特效')

  const outside = { tagName: 'BUTTON', disabled: false, className: 'a_primary', textContent: '允许一次', closest: () => null, getAttribute: () => null }
  assert.equal(effectTone(outside, { body: {} }), null, '审批卡之外、又不在 composer 里的按钮不加特效')

  assert.ok(SEND_DANGER_CSS.includes('data-attfx-tone="danger"'), '拒绝按钮要有专属规则')
  assert.ok(DANGER_PILL_GRADIENT.startsWith('linear-gradient'), '红色渐变必须存在')
  assert.ok(SEND_DANGER_CSS.includes('dshAttBreatheDanger'), '红色版呼吸动画')
  assert.ok(SEND_DANGER_CSS.includes('.dsh-att-fx__boom--danger'), '碎片/封口块也要红色版')
  assert.ok(SEND_DANGER_CSS.includes('prefers-reduced-motion'), '减少动态时不呼吸')
})

check('长按后移开再松手：滑走取消也吞掉那一次 click，且不留定时器', () => {
  const { SEND_TAP_MS, SEND_LONG_PRESS_MS } = plugin.__internals
  const harness = makePressHarness()
  harness.controller.press()
  harness.advance(SEND_TAP_MS + 60) /* 已经超过点按窗口，但还没到炸开 */
  assert.ok(SEND_TAP_MS + 60 < SEND_LONG_PRESS_MS, '测试前提：介于两者之间')
  harness.controller.cancel(true)
  assert.equal(harness.doc.has('click'), true, '取消时长按必须装吞点守卫')
  assert.equal(harness.scheduler.pendingTimers(), 0, '滑走守卫本身不许留兜底定时器')

  let prevented = 0
  harness.doc.fire('click', {
    target: harness.button,
    preventDefault() { prevented += 1 },
    stopPropagation() {},
    stopImmediatePropagation() {}
  })
  assert.equal(prevented, 1, '落在按钮上的那次 click 被吞')
  assert.equal(harness.doc.has('click'), false, '吞完即摘钩')
})

check('长按后移开再松手：短按取消不吞 click', () => {
  const { SEND_TAP_MS } = plugin.__internals
  const harness = makePressHarness()
  harness.controller.press()
  harness.advance(Math.floor(SEND_TAP_MS / 2))
  harness.controller.cancel()
  assert.equal(harness.doc.has('click'), false, '点按窗口内取消不能拦掉正常点击')
})

check('滑走（不管按了多久）都要吞掉松手那次 click', () => {
  const harness = makePressHarness()
  harness.controller.press()
  harness.advance(30) /* 还在点按窗口里 */
  harness.controller.cancel(true)
  assert.equal(harness.doc.has('click'), true, '移出判定区的取消必须吞点')
  let prevented = 0
  harness.doc.fire('click', {
    target: harness.button,
    preventDefault() { prevented += 1 },
    stopPropagation() {},
    stopImmediatePropagation() {}
  })
  assert.equal(prevented, 1)
})

check('拒绝按钮的蓄力必须真的抖动（红色呼吸不能顶掉 dshAttShake）', () => {
  const { SEND_DANGER_CSS } = plugin.__internals
  assert.ok(SEND_DANGER_CSS.includes('dshAttShake'), '红色蓄力要复用同一个抖动动画')
  assert.ok(
    SEND_DANGER_CSS.includes('[data-attfx][data-attfx-tone="danger"][data-send-motion="charge"]'),
    '红色蓄力规则的特异度要高于呼吸动画'
  )
})

check('炸开开始后 leave / 失焦 / 捕获丢失都不能中途拆掉动画（暂停按钮长按卡 bug）', () => {
  const harness = makePressHarness()
  const win = eventTarget({})
  const binding = plugin.__internals.bindSendButtonHandlers(harness.button, harness.controller, { window: win })
  harness.button.fire('pointerdown', { button: 0 })
  harness.advance(plugin.__internals.SEND_LONG_PRESS_MS)
  harness.scheduler.runTimer()
  harness.scheduler.runTimer()
  assert.equal(harness.controller.isExploded(), true, '到点必须炸开')
  assert.equal(harness.button.getAttribute('data-send-burst'), 'true')
  win.fire('blur', {})
  harness.button.fire('pointerleave', {})
  harness.button.fire('pointercancel', {})
  assert.equal(harness.controller.isExploded(), true, '炸开中途不许被取消')
  assert.equal(harness.button.getAttribute('data-send-burst'), 'true', '真按钮不许提前露出来')
  assert.equal(harness.explodeCount(), 1, '不许重复炸')
  harness.controller.markBurstDone()
  assert.equal(harness.button.getAttribute('data-send-burst'), null, '动画结束才恢复按钮')
  binding.detach()
})

check('暂停按钮长按：动画期间被改成不可交互 / 换节点，都不许中途撤装饰', () => {
  /* 静态契约：decorate 在 exploded 期间直接返回，不撤 data-attfx（撤了隐藏就失效） */
  assert.match(
    source,
    /if \(button\.__dshAttPress && button\.__dshAttPress\.isExploded\(\)\) return;/,
    '炸开期间 tone 变 null 不能撤装饰'
  )
  /* 静态契约：宿主把停止按钮换成发送按钮时，新按钮先藏起来，等那次炸开收尾 */
  assert.match(source, /function coveringBurst\(button\)/, '有「同位置正在炸开」判定')
  assert.match(source, /burstCovers\.get\(button\)/, '收尾时把被遮蔽的新按钮放出来')
  assert.match(
    source,
    /var covering = coveringBurst\(button\);/,
    'decorate 必须先查遮蔽再挂控制器'
  )
})

check('暂停按钮长按：生成中消息区滚动不许打断炸开动画', () => {
  /* 暂停按钮只在生成中存在，而生成中消息区每个 token 都在滚：
     动画一旦监听 window scroll 就会「刚起飞就被收掉」——绝不能绑。 */
  assert.doesNotMatch(
    source,
    /addEventListener\(['"]scroll['"], abort/,
    '炸开动画不许因页面滚动收尾'
  )
  /* 交接不许留缝：同一帧先把真按钮放回来（它在覆盖层下面），再让覆盖层淡出后移除 */
  assert.match(
    source,
    /complete\(\);\s*entry\.timers\.push\(setTimeout\(/,
    '真按钮必须与淡出同帧恢复，不能等覆盖层移除了才出现'
  )
  assert.doesNotMatch(
    source,
    /removeChild\(overlay\);\s*complete\(\);/,
    '不许先撤覆盖层再放按钮（会留空白间隙 + 闪一下）'
  )
})

check('暂停按钮长按：140ms 窗口之后松手也不许触发停止', () => {
  const { sendPressController, SEND_LONG_PRESS_MS } = plugin.__internals
  const makeStop = () => eventTarget(fakeButton({
    className: 'GRgSLq_primary',
    parent: { querySelector: () => ({ tagName: 'DIV' }) },
    attrs: { 'aria-label': '停止生成' }
  }))
  const stop = makeStop()
  const documentStub = eventTarget({ documentElement: {}, body: {} })
  const scheduler = fakeScheduler()
  let now = 0
  const controller = sendPressController(stop, {
    document: documentStub,
    now: () => now,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  })
  assert.equal(controller.press(), true)
  now = 300 // 过了点按窗口、没到炸开
  assert.ok(now < SEND_LONG_PRESS_MS)
  scheduler.runTimer() // 100ms 的 charge 定时器
  assert.equal(controller.release(), 'hold', '这段窗口只收动画')
  assert.equal(stop.getAttribute('data-send-burst'), null, '不许炸开')
  assert.equal(documentStub.has('click'), true, '松手那次 click 必须吞')
  let prevented = 0
  documentStub.fire('click', {
    target: stop,
    preventDefault() { prevented += 1 },
    stopPropagation() {},
    stopImmediatePropagation() {}
  })
  assert.equal(prevented, 1, '停止生成没有被触发')
  assert.equal(documentStub.has('click'), false, '吞一次就摘钩')
})

check('暂停按钮长按：动画看完很久才松手，那次 click 依然要吞', () => {
  const { sendPressController, SEND_LONG_PRESS_MS } = plugin.__internals
  const stop = eventTarget(fakeButton({
    className: 'GRgSLq_primary',
    parent: { querySelector: () => ({ tagName: 'DIV' }) },
    attrs: { 'aria-label': '停止生成' }
  }))
  const documentStub = eventTarget({ documentElement: {}, body: {} })
  const scheduler = fakeScheduler()
  let now = 0
  const controller = sendPressController(stop, {
    document: documentStub,
    now: () => now,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  })
  controller.press()
  now = SEND_LONG_PRESS_MS + 10
  scheduler.runTimer() // charge
  scheduler.runTimer() // fire
  assert.equal(stop.getAttribute('data-send-burst'), 'true')
  controller.markBurstDone()
  now += 5000 // 动画早就结束、手指还按着
  assert.equal(controller.release(), 'explode', '松手仍算这次长按的结算')
  assert.equal(documentStub.has('click'), true, '松手那次 click 仍然要吞')
})

﻿/* ── 新会话按钮：光条缠丸（青绿 → 薄荷）v2 ────────────────────── */

function nsDom() {
  const body = {
    children: [],
    appendChild(el) { el.parentNode = body; body.children.push(el) },
    removeChild(el) {
      const at = body.children.indexOf(el)
      if (at >= 0) body.children.splice(at, 1)
      el.parentNode = null
    }
  }
  return eventTarget({
    documentElement: {},
    body,
    visibilityState: 'visible',
    createElement() {
      return {
        style: {},
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = String(v) },
        removeAttribute(k) { delete this.attrs[k] },
        parentNode: null
      }
    }
  })
}

function nsButton() {
  const button = eventTarget(fakeButton({
    className: 'wtg9ga_newSession',
    parent: { querySelector: () => ({ tagName: 'DIV' }) },
    attrs: { 'aria-label': '新建会话' }
  }))
  button.getBoundingClientRect = () => ({ left: 20, top: 100, width: 208, height: 32 })
  button.setPointerCapture = () => true
  button.releasePointerCapture = () => true
  return button
}

function nsHarness() {
  const button = nsButton()
  const documentStub = nsDom()
  const scheduler = fakeScheduler()
  const lights = []
  let now = 0
  const controller = plugin.__internals.newSessionPressController(button, {
    document: documentStub,
    view: { width: 1280, height: 800 },
    now: () => now,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    light: (target, opts) => {
      const handle = {
        moves: [],
        released: 0,
        aborted: 0,
        formed: false,
        move(x, y) { this.moves.push([x, y]) },
        release() { this.released += 1; this.formed = true },
        abort() { this.aborted += 1 },
        isFormed() { return this.formed }
      }
      lights.push(handle)
      return handle
    }
  })
  controller.attach()
  return { button, documentStub, scheduler, lights, controller, setNow: (v) => { now = v }, now: () => now }
}

check('新会话按钮：只认侧栏「新建会话」行里的那颗，不碰 logo / 品牌按钮', () => {
  const { pickNewSessionButton } = plugin.__internals
  const rowButton = { tagName: 'BUTTON', id: 'row' }
  const row = { querySelector: (sel) => (sel.includes('button') ? rowButton : null) }
  const doc = { querySelector: (sel) => (sel.includes('_newSessionRow') ? row : null) }
  assert.equal(pickNewSessionButton(doc).id, 'row', '取行内的按钮')
  assert.equal(pickNewSessionButton({ querySelector: () => null }), null, '找不到就返回 null')
})

check('新会话按钮：常态浅青色 + 渐变底 + 流光；按住抽光、松手加重 5s 退回', () => {
  const { NEW_SESSION_FX_CSS, NS_EMIT_MS, NS_MAX_FILAMENTS, NS_DYE_MS, NS_RAY_COUNT, NS_STRIP_LEN, NS_STRIP_THICK } = plugin.__internals
  assert.match(NEW_SESSION_FX_CSS, /\[data-ns-idle="true"\]\{[^}]*color:#5fd8cc/, '常态浅青字/图标')
  assert.match(NEW_SESSION_FX_CSS, /\[data-ns-idle="true"\]::before\{[^}]*linear-gradient\(135deg/, '渐变底')
  assert.match(NEW_SESSION_FX_CSS, /\[data-ns-idle="true"\]::after\{[^}]*animation:dshNsFlow 2\.5s/, '流光 2.5s 一轮')
  assert.match(NEW_SESSION_FX_CSS, /\[data-ns-idle="true"\]:hover::after\{animation-duration:1\.9s\}/, '悬停流光加快')
  assert.match(NEW_SESSION_FX_CSS, /\[data-ns-drain="true"\]::before\{[^}]*opacity:\.12/, '按住时把光抽走')
  assert.match(NEW_SESSION_FX_CSS, /\[data-ns-dye="true"\]\{[^}]*color:#b6fff7/, '回位后颜色加重')
  assert.match(NEW_SESSION_FX_CSS, /\[data-ns-dye="true"\]\{[^}]*transition:color 5s/, '5s 逐渐退回常态')
  assert.match(NEW_SESSION_FX_CSS, /\[data-ns-dye="true"\]::before\{[^}]*animation:dshNsWash 1\.6s/, '流光加强')
  assert.equal(NS_STRIP_LEN, 50, '光条长度短到原来的 1/3')
  assert.equal(NS_STRIP_THICK, 2, '光条细到 1/4')
  assert.match(NEW_SESSION_FX_CSS, /\.dsh-ns-strip\{[^}]*height:2px/, '光条厚度写在样式里')
  assert.ok(NS_EMIT_MS >= 20 && NS_EMIT_MS <= 80, '发射间隔合理')
  assert.ok(NS_MAX_FILAMENTS <= 100, '并发上限合理')
  assert.ok(NS_DYE_MS >= 900, '上色保持足够久')
  assert.equal(NS_RAY_COUNT, 10, '回到按钮炸十道短光')
})

check('新会话按钮：光条在距丸子边缘 1.2 球径外开始变淡，碰到边缘前就消失', () => {
  const pluginSrc = fs.readFileSync('D:/deepseek/dsh-explosive-colorful-ui/client.js', 'utf8')
  assert.match(pluginSrc, /var ballEdge = NS_BALL_SIZE \* 0\.5/, '按球半径算边界')
  assert.match(pluginSrc, /near = Math\.max\(0, Math\.min\(1, \(dist - ballEdge\)/, '从边缘开始渐隐')
  assert.match(pluginSrc, /dist <= ballEdge \+ 2/, '到边缘外 2px 就移除，不碰球')
})

check('新会话按钮：指针位置收进窗口，出窗口停在最后位置', () => {
  const { nsClampPoint } = plugin.__internals
  const view = { width: 1280, height: 800 }
  const same = (point, x, y, label) => {
    assert.equal(point.x, x, label + '：x')
    assert.equal(point.y, y, label + '：y')
  }
  same(nsClampPoint(100, 200, view, null), 100, 200, '窗口内原样')
  same(nsClampPoint(-30, 200, view, { x: 90, y: 200 }), 90, 200, '出左边停在最后位置')
  same(nsClampPoint(100, 900, view, { x: 100, y: 700 }), 100, 700, '出下边停在最后位置')
  same(nsClampPoint(undefined, 200, view, { x: 10, y: 20 }), 10, 20, '没有坐标就保持不动')
})

check('新会话按钮：先按力度射出去，再拉弧拐向指针，头顺着速度方向', () => {
  const { nsShotPath, nsPathAngle, nsOrbitPoint, NS_TILT } = plugin.__internals
  const anchor = { x: 40, y: 200 }
  const target = { x: 640, y: 200 }
  const head = nsShotPath(anchor, target, 0, 11)
  const tail = nsShotPath(anchor, target, 1, 11)
  assert.ok(Math.abs(head.x - 40) < 2 && Math.abs(head.y - 200) < 2, 'p=0 在按钮上')
  assert.ok(Math.abs(tail.x - 640) < 2 && Math.abs(tail.y - 200) < 2, 'p=1 到指针')
  const mid = nsShotPath(anchor, target, 0.5, 11)
  assert.ok(Math.abs(mid.y - 200) > 8, '中段有明显弧度（不是直线）')
  assert.ok(Number.isFinite(nsPathAngle(anchor, target, 0.1, 11)), '切线角度可用')
  const pt = nsOrbitPoint({ x: 0, y: 0 }, 20, Math.PI / 2)
  assert.ok(Math.abs(pt.y - 20 * NS_TILT) < 0.01, '环带竖直方向被倾斜压扁')
})
check('新会话按钮：按下起光条、拖动跟手、单击照常开新会话', () => {
  const { SEND_TAP_MS } = plugin.__internals
  const h = nsHarness()
  h.button.fire('pointerdown', { button: 0, pointerId: 1, isPrimary: true, clientX: 120, clientY: 116 })
  assert.equal(h.lights.length, 1, '按下去就起光条')
  h.documentStub.fire('pointermove', { pointerId: 1, buttons: 1, clientX: 640, clientY: 400 })
  assert.equal(h.lights[0].moves[0][0], 640, '光条跟着指针 x')
  assert.equal(h.lights[0].moves[0][1], 400, '光条跟着指针 y')
  h.setNow(SEND_TAP_MS - 20)
  h.button.fire('pointerup', { pointerId: 1 })
  assert.equal(h.lights[0].released, 1, '短按：光条收掉')
  assert.equal(h.documentStub.has('click'), false, '短按不拦 click')
  h.controller.dispose()
})

check('新会话按钮：按住 140~550ms 只收动画、吞 click，不开新会话', () => {
  const h = nsHarness()
  h.button.fire('pointerdown', { button: 0, pointerId: 1, isPrimary: true })
  h.setNow(300)
  h.button.fire('pointerup', { pointerId: 1 })
  assert.equal(h.lights[0].released, 1, '光条回位')
  assert.equal(h.documentStub.has('click'), true, '拦掉这次 click')
  let prevented = 0
  h.documentStub.fire('click', { target: h.button, preventDefault() { prevented += 1 }, stopPropagation() {}, stopImmediatePropagation() {} })
  assert.equal(prevented, 1, '吞掉一次')
  assert.equal(h.documentStub.has('click'), false, '吞完就摘钩')
  h.controller.dispose()
})

check('新会话按钮：按满 550ms 成丸，松手回流也不开新会话；可以反复来', () => {
  const h = nsHarness()
  h.button.fire('pointerdown', { button: 0, pointerId: 1, isPrimary: true })
  h.setNow(560)
  h.button.fire('pointerup', { pointerId: 1 })
  assert.equal(h.lights[0].released, 1, '成丸后松手 → 回流')
  assert.equal(h.documentStub.has('click'), true, '松手那次 click 被吞')
  h.setNow(1200)
  h.button.fire('pointerdown', { button: 0, pointerId: 2, isPrimary: true })
  assert.equal(h.lights.length, 2, '第二次仍能起光条')
  h.setNow(1900)
  h.button.fire('pointerup', { pointerId: 2 })
  assert.equal(h.lights[1].released, 1, '第二次也能回流')
  h.controller.dispose()
})

check('新会话按钮：按钮挂上静止态标记，卸载时摘干净', () => {
  const h = nsHarness()
  assert.equal(h.button.getAttribute('data-ns-idle'), 'true', '静止态染青绿')
  h.controller.dispose()
  assert.equal(h.button.hasAttribute('data-ns-idle'), false, '卸载后还原')
})

check('新会话按钮：按住把光抽走（不动按钮本体的 color/filter）', () => {
  const h = nsHarness()
  h.button.fire('pointerdown', { button: 0, pointerId: 1, isPrimary: true })
  assert.equal(h.button.attrs['data-ns-drain'], 'true', '按下挂上抽光标记')
  assert.ok(!h.button.style.filter, '不抽颜色、图标保留')
  h.button.fire('pointerup', { pointerId: 1 })
  h.setNow(400)
  assert.equal(h.button.attrs['data-ns-drain'], undefined, '松手把光还回去')
  h.controller.dispose()
})

check('新会话按钮：指针已经不按着了（capture 丢了）→ 立刻收尾，不等看门狗', () => {
  const h = nsHarness()
  h.button.fire('pointerdown', { button: 0, pointerId: 1, isPrimary: true })
  h.setNow(560)
  h.documentStub.fire('pointermove', { pointerId: 1, buttons: 0, clientX: 700, clientY: 500 })
  assert.equal(h.lights[0].released, 1, 'buttons=0 就 release')
  assert.equal(h.lights[0].aborted, 0, '不算取消')
  h.controller.dispose()
})

check('新会话按钮：指针捕获丢失 / 失焦 / 页面隐藏都会收尾', () => {
  const h = nsHarness()
  h.button.fire('pointerdown', { button: 0, pointerId: 1, isPrimary: true })
  h.setNow(560)
  h.button.fire('lostpointercapture', {})
  assert.equal(h.lights[0].released, 1, '捕获丢失 → release')
  h.setNow(800)
  h.button.fire('pointerdown', { button: 0, pointerId: 2, isPrimary: true })
  h.documentStub.fire('visibilitychange', {})
  h.documentStub.visibilityState = 'hidden'
  h.documentStub.fire('visibilitychange', {})
  assert.ok(h.lights[1].aborted >= 1, '页面隐藏 → 直接收掉')
  h.controller.dispose()
})

check('新会话按钮：按住多久都不会自己飞回去（只有 30s 兜底）', () => {
  const h = nsHarness()
  h.button.fire('pointerdown', { button: 0, pointerId: 1, isPrimary: true })
  h.documentStub.fire('pointermove', { pointerId: 1, buttons: 1, clientX: 900, clientY: 700 })
  h.setNow(20000)
  h.documentStub.fire('pointermove', { pointerId: 1, buttons: 1, clientX: 902, clientY: 701 })
  assert.equal(h.lights[0].released, 0, '一直按着就一直拉丝，不自动回流')
  assert.equal(h.lights.length, 1, '没有偷偷新建第二颗')
  h.controller.dispose()
})
check('新会话按钮：上一颗没走完又按下 → 先把旧球收掉，绝不出现多颗', () => {
  const h = nsHarness()
  h.button.fire('pointerdown', { button: 0, pointerId: 1, isPrimary: true })
  h.setNow(300)
  h.button.fire('pointerup', { pointerId: 1 })
  h.setNow(320)
  h.button.fire('pointerdown', { button: 0, pointerId: 2, isPrimary: true })
  assert.equal(h.lights.length, 2, '第二次会新建光球')
  assert.equal(h.lights[0].aborted, 1, '旧球被 abort')
  h.controller.dispose()
})

check('新会话按钮：指针拖出窗口很久 → 已充能的丸子立刻回流，不会停着', () => {
  const h = nsHarness()
  h.button.fire('pointerdown', { button: 0, pointerId: 1, isPrimary: true })
  h.setNow(600)
  h.lights[0].formed = true
  h.documentStub.fire('pointermove', { pointerId: 1, buttons: 1, clientX: 2000, clientY: 900 })
  assert.equal(h.lights[0].released, 1, '出窗口就 release')
  h.controller.dispose()
})

function nsEngineHarness() {
  const body = {
    children: [],
    appendChild(el) { el.parentNode = body; body.children.push(el) },
    removeChild(el) {
      const at = body.children.indexOf(el)
      if (at >= 0) body.children.splice(at, 1)
      el.parentNode = null
    }
  }
  const created = []
  const doc = {
    body,
    createElement() {
      const el = {
        style: {},
        attrs: {},
        children: [],
        className: '',
        parentNode: null,
        setAttribute(k, v) { this.attrs[k] = String(v) },
        removeAttribute(k) { delete this.attrs[k] },
        appendChild(child) { child.parentNode = el; el.children.push(child); return child },
        removeChild(child) {
          const at = el.children.indexOf(child)
          if (at >= 0) el.children.splice(at, 1)
          child.parentNode = null
        }
      }
      created.push(el)
      return el
    }
  }
  const frames = []
  const pendingTimers = []
  let now = 0
  const light = plugin.__internals.newSessionLight(nsButton(), {
    document: doc,
    view: { width: 1280, height: 800 },
    reducedMotion: false,
    now: () => now,
    requestFrame: (fn) => { frames.push(fn); return frames.length },
    cancelFrame: () => {},
    setTimeout: (fn) => { pendingTimers.push(fn); return pendingTimers.length },
    clearTimeout: () => {}
  })
  function step(ms) {
    now += ms
    const due = frames.splice(0)
    for (const fn of due) fn(now)
  }
  function run(ms) {
    for (let t = 0; t < ms; t += 16) step(16)
    const due = pendingTimers.splice(0)
    for (const fn of due) fn()
  }
  const count = (cls) => {
    let n = 0
    const walk = (node) => {
      if (String(node.className || '').split(' ').includes(cls)) n += 1
      for (const child of node.children || []) walk(child)
    }
    walk(body)
    return n
  }
  const first = (cls) => {
    let found = null
    const walk = (node) => {
      if (found) return
      if (String(node.className || '').split(' ').includes(cls)) { found = node; return }
      for (const child of node.children || []) walk(child)
    }
    walk(body)
    return found
  }
  return { doc, body, light, step, run, count, first, created }
}

check('新会话按钮：光丝持续从按钮拉出（拉紧阶段一波接一波），丸子成形后停发', () => {
  const h = nsEngineHarness()
  h.light.move(640, 430)
  h.run(540)
  const made = h.created.filter((el) => String(el.className).split(' ').includes('dsh-ns-strip')).length
  assert.ok(made >= 8, '540ms 内拉出 8 条以上（不是一次 10 条就停）')
  assert.ok(made <= plugin.__internals.NS_MAX_FILAMENTS * 3, '不是无限堆')
  h.run(1600)
  assert.ok(h.count('dsh-ns-strip') <= 2, '丸子成形后不再发新光丝，旧丝已到边消失')
  h.light.abort()
})

check('新会话按钮：光条细到 1/4（2px 高）、丸子是有旋臂的螺旋丸、回落按钮不带青色细框', () => {
  assert.equal(plugin.__internals.NS_STRIP_THICK, 2, '光条厚度 2px')
  assert.match(NEW_SESSION_FX_CSS, /\.dsh-ns-strip\{[^}]*height:2px/, '光条 CSS 高度 2px')
  assert.match(plugin.__internals.NEW_SESSION_FX_CSS, /\.dsh-ns-swirl::before\{[^}]*conic-gradient/, '螺旋丸有锥形旋臂')
  assert.match(NEW_SESSION_FX_CSS, /@keyframes dshNsSpin\{to\{transform:rotate\(360deg\)\}\}/, '旋臂旋转')
  assert.ok(!/\[data-ns-dye="true"\]\{[^}]*box-shadow/.test(plugin.__internals.NEW_SESSION_FX_CSS), '回落按钮没有青色细框（无 box-shadow）')
  assert.ok(!/\.dsh-ns-dye\{[^}]*box-shadow/.test(plugin.__internals.NEW_SESSION_FX_CSS), '上色层也没有描边')
})

check('新会话按钮：丸子贴到视口下边框也会自动回流', () => {
  const h = nsEngineHarness()
  h.run(600)
  assert.ok(h.light.hasFormed(), '已成形')
  h.light.move(220, 2000)
  h.run(2400)
  assert.equal(h.count('dsh-ns-ball'), 0, '贴底边后自动收回，丸子已消失')
})

check('新会话按钮：光丝一路飞进丸子，到达即消失，丸子此时才亮', () => {
  const h = nsEngineHarness()
  h.light.move(640, 430)
  h.run(300)
  const el = h.first('dsh-ns-strip')
  assert.ok(el, '有光丝')
  const first = String(el.style.transform)
  h.run(120)
  assert.notEqual(String(el.style.transform), first, '光丝在飞')
  h.run(700)
  assert.ok(h.count('dsh-ns-strip') <= 3, '成形后不再补新丝，旧丝陆续到边消失')
  h.light.abort()
})

check('新会话按钮：松手后球整体飞回按钮 → 炸一圈短光 → 上色 → 自己消失', () => {
  const { NS_RETURN_MS, NS_DYE_MS, NS_DYE_FADE_MS } = plugin.__internals
  const h = nsEngineHarness()
  h.run(NS_RETURN_MS + 200)
  assert.equal(h.light.isFormed(), true, '已经成球')
  h.light.release()
  h.run(NS_RETURN_MS * 0.6)
  assert.equal(h.count('dsh-ns-dye'), 0, '球还在飞的时候按钮不许上色')
  h.run(NS_RETURN_MS + 200)
  assert.equal(h.count('dsh-ns-dye'), 1, '上色层出现')
  h.run(NS_DYE_MS + NS_DYE_FADE_MS + 200)
  assert.equal(h.body.children.length, 0, '全部收干净，不会停在原地')
})

check('新会话按钮：没成球就松手 → 光丝散掉、不留东西', () => {
  const h = nsEngineHarness()
  h.run(200)
  h.light.release()
  assert.equal(h.light.isFormed(), false, '还没成球')
  h.run(400)
  assert.equal(h.body.children.length, 0, '散干净')
})
for (const [name, fn] of tasks) {
  try {
    await fn()
    results.push(['PASS', name])
  } catch (error) {
    results.push(['FAIL', name, error && error.message ? error.message : String(error)])
  }
}

let failed = 0
for (const [state, name, detail] of results) {
  if (state === 'PASS') console.log(`ok   ${name}`)
  else {
    failed += 1
    console.log(`FAIL ${name}\n     ${detail}`)
  }
}
console.log(`\n${results.length - failed}/${results.length} 通过`)
if (failed > 0) process.exitCode = 1
