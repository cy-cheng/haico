'use strict'
// Transcript player: renders a simulated chat channel from tools/discord-sim/out/transcript.json (format in README of the task).
// Query params: ?transcript=PATH (alias ?src=) default ../out/transcript.json, ?speed=N (default 1).
// Hooks for the recorder: window.__done (bool), window.__error, window.__stepHook(event, phase) (awaited if defined).

const params = new URLSearchParams(location.search)
const SPEED = Math.max(0.05, parseFloat(params.get('speed') || '1') || 1)
// The member whose screen this is: only their typing shows in the composer; others show "X is typing…". ?viewer=NAME|id, else meta.viewer, else the first member.
let VIEWER = params.get('viewer') || null
const SRC = params.get('transcript') || params.get('src') || '../out/transcript.json'
window.__done = false
window.__error = null
window.__log = []

const $ = (sel, root = document) => root.querySelector(sel)
function h(tag, cls, text) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined && text !== null) e.textContent = text
  return e
}
const sleep = ms => new Promise(r => setTimeout(r, Math.max(0, ms) / SPEED))
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const raf = () => new Promise(r => requestAnimationFrame(() => r()))

const PALETTE = ['#7c8cff', '#f06fb0', '#f0b232', '#3fc77a', '#ff7a7c', '#33c1f5', '#b27ae0', '#f0904a']
const state = {
  meta: null, members: new Map(), botId: null, now: Date.now(), msgs: new Map(), last: null, thinking: false,
  modal: null, jobs: new Set(), typingNow: null, hidden: new Set(), tz: 'UTC', channelName: 'channel', pending: new Map(),
}

// ---------------------------------------------------------------------------------------------- people
function person(id) {
  if (id && state.members.has(id)) return state.members.get(id)
  if (id === state.botId || id === 'bot') return { id, name: 'Waymark', bot: true, color: '#5865f2' }
  return { id, name: id ? String(id) : 'Unknown', color: '#949ba4', unknown: true }
}
function initialOf(name) { return Array.from(String(name).trim())[0] || '?' }
// Waymark avatar: the app's green, a white map pin with a trail-marker flag in it (also assets/waymark-avatar.svg).
const BOT_SVG = '<svg viewBox="0 0 64 64"><defs><linearGradient id="wmg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a8a62"/><stop offset="1" stop-color="#14533a"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#wmg)"/><path d="M32 53s-15-12.6-15-24.5a15 15 0 0130 0C47 40.4 32 53 32 53z" fill="#fff"/><path d="M27.5 37V19.5" stroke="#1d6b4b" stroke-width="2.6" stroke-linecap="round"/><path d="M28.6 19.8l10.4 4.3-10.4 4.4z" fill="#14988a"/><ellipse cx="32" cy="55.5" rx="7" ry="1.6" fill="#0d3a28" opacity=".35"/></svg>'
function avatar(p, cls = '') {
  const a = h('div', 'avatar ' + cls + (p.bot ? ' bot' : ''))
  if (p.bot) a.innerHTML = BOT_SVG
  else { a.textContent = initialOf(p.name); a.style.background = p.color }
  return a
}
function tag() {
  const t = h('span', 'tag')
  t.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>APP'
  return t
}

// ---------------------------------------------------------------------------------------------- time
function clockText(ms) {
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: state.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms)) }
  catch { return new Date(ms).toISOString().slice(11, 16) }
}
function dayText(ms) {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: state.tz, year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(ms)) }
  catch { return new Date(ms).toDateString() }
}
function relText(target, now) {
  const s = Math.round((target - now) / 1000), a = Math.abs(s)
  if (a < 45) return s < 0 ? 'just now' : 'in a few seconds'
  const units = [[86400, 'day'], [3600, 'hour'], [60, 'minute']]
  for (const [sec, name] of units) {
    if (a >= sec) { const n = Math.round(a / sec); const w = `${n} ${name}${n === 1 ? '' : 's'}`; return s < 0 ? `${w} ago` : `in ${w}` }
  }
  return 'just now'
}

// ---------------------------------------------------------------------------------------------- markdown
function findClose(src, delim, from) {
  let i = from
  while (i < src.length) {
    const e = src.indexOf(delim, i)
    if (e < 0) return -1
    if (e > from && src[e - 1] !== '\\') return e
    i = e + 1
  }
  return -1
}
function inline(src, o = {}) {
  const frag = document.createDocumentFragment()
  let buf = ''
  const flush = () => { if (buf) { frag.append(buf); buf = '' } }
  const wrap = (tagName, inner) => { flush(); const e = document.createElement(tagName); e.append(inline(inner, o)); frag.append(e) }
  let i = 0
  const n = src.length
  while (i < n) {
    const c = src[i]
    const rest = src.slice(i)
    if (c === '\\' && i + 1 < n && /[\\`*_~|<>()[\]#!.+\-:]/.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue }
    if (c === '`') {
      const e = src.indexOf('`', i + 1)
      if (e > i + 1) { flush(); frag.append(h('code', '', src.slice(i + 1, e))); i = e + 1; continue }
    }
    if (rest.startsWith('**')) { const e = findClose(src, '**', i + 2); if (e > 0) { wrap('strong', src.slice(i + 2, e)); i = e + 2; continue } }
    if (rest.startsWith('__')) { const e = findClose(src, '__', i + 2); if (e > 0) { wrap('u', src.slice(i + 2, e)); i = e + 2; continue } }
    if (rest.startsWith('~~')) { const e = findClose(src, '~~', i + 2); if (e > 0) { wrap('s', src.slice(i + 2, e)); i = e + 2; continue } }
    if (c === '*' && src[i + 1] !== ' ') {
      let e = findClose(src, '*', i + 1)
      while (e > 0 && src[e + 1] === '*') e = findClose(src, '*', e + 2)
      if (e > 0) { wrap('em', src.slice(i + 1, e)); i = e + 1; continue }
    }
    if (c === '_' && !/[A-Za-z0-9]/.test(src[i - 1] || ' ') && src[i + 1] !== ' ') {
      const e = findClose(src, '_', i + 1)
      if (e > 0 && !/[A-Za-z0-9]/.test(src[e + 1] || ' ')) { wrap('em', src.slice(i + 1, e)); i = e + 1; continue }
    }
    if (c === '<') {
      let m
      if ((m = /^<(https?:\/\/[^\s>]+)>/.exec(rest))) { flush(); const a = h('a', 'link', m[1]); a.href = m[1]; frag.append(a); i += m[0].length; continue }
      if ((m = /^<@[!&]?([^>\s]+)>/.exec(rest))) { flush(); frag.append(h('span', 'mention', '@' + person(m[1]).name)); i += m[0].length; continue }
      if ((m = /^<#([^>\s]+)>/.exec(rest))) { flush(); frag.append(h('span', 'mention', '#' + (m[1] === (state.meta?.channel?.id) ? state.channelName : 'channel'))); i += m[0].length; continue }
      if ((m = /^<t:(-?\d+)(?::([A-Za-z]))?>/.exec(rest))) {
        flush()
        const ms = Number(m[1]) * 1000, f = m[2] || 'f'
        let text
        if (f === 'R') text = relText(ms, state.now)
        else if (f === 't' || f === 'T') text = clockText(ms)
        else if (f === 'd' || f === 'D') text = dayText(ms)
        else text = dayText(ms) + ' ' + clockText(ms)
        frag.append(h('span', 'ts', text)); i += m[0].length; continue
      }
      if ((m = /^<a?:(\w+):\d+>/.exec(rest))) { flush(); frag.append(h('span', 'cemoji', ':' + m[1] + ':')); i += m[0].length; continue }
    }
    if (c === '[' && o.masked) {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/.exec(rest)
      if (m) { flush(); const a = h('a', 'link'); a.href = m[2]; a.append(inline(m[1], o)); frag.append(a); i += m[0].length; continue }
    }
    if (c === 'h' && !/[A-Za-z0-9]/.test(src[i - 1] || ' ')) {
      const m = /^https?:\/\/[^\s<>]+/.exec(rest)
      if (m) {
        const url = m[0].replace(/[.,;:!?)]+$/, '')
        flush(); const a = h('a', 'link', url); a.href = url; frag.append(a); i += url.length; continue
      }
    }
    buf += c; i++
  }
  flush()
  return frag
}
// Block-level subset: ``` fences, > quotes, # headings, -# subtext. Everything else is plain lines (pre-wrap keeps the \n).
function markdown(text, o = {}) {
  const root = document.createDocumentFragment()
  const parts = String(text ?? '').split(/```(?:[\w+-]*\n)?([\s\S]*?)```/)
  parts.forEach((part, k) => {
    if (k % 2) { root.append(h('pre', 'code', part.replace(/\n$/, ''))); return }
    const lines = part.split('\n')
    let quote = null
    lines.forEach((line, li) => {
      const eol = li < lines.length - 1 ? '\n' : ''
      let m
      if ((m = /^>\s?(.*)$/.exec(line))) {
        if (!quote) { quote = h('div', 'quote'); root.append(quote) }
        quote.append(inline(m[1], o), eol && '\n')
        return
      }
      quote = null
      if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) { const d = h('div', 'h' + m[1].length); d.append(inline(m[2], o)); root.append(d); return }
      if ((m = /^-#\s+(.*)$/.exec(line))) { const d = h('div', 'sub'); d.append(inline(m[1], o)); root.append(d); return }
      root.append(inline(line, o), eol)
    })
  })
  return root
}

// ---------------------------------------------------------------------------------------------- embeds and components
function colorHex(n) { return typeof n === 'number' ? '#' + (n & 0xffffff).toString(16).padStart(6, '0') : null }
function fallbackTile(cls, label) {
  const f = h('div', cls + ' fallback')
  f.append(h('div', 'pin', '📍'), h('div', '', label || 'Photo unavailable'))
  return f
}
function imageEl(url, cls, label) {
  const img = document.createElement('img')
  img.className = cls
  img.referrerPolicy = 'no-referrer'
  img.alt = ''
  img.addEventListener('error', () => img.replaceWith(fallbackTile(cls, label)), { once: true })
  img.src = url
  return img
}
function renderEmbed(e) {
  const box = h('div', 'embed')
  const bar = colorHex(e.color)
  if (bar) box.style.setProperty('--bar', bar)
  const grid = h('div', 'embed-grid')
  const main = h('div', 'embed-main')
  grid.append(main)
  if (e.author?.name) {
    const a = h('div', 'e-author')
    if (e.author.icon_url) { const i = imageEl(e.author.icon_url, 'e-aicon'); i.style.cssText = 'width:26px;height:26px;border-radius:50%'; a.append(i) }
    a.append(h('span', '', e.author.name)); main.append(a)
  }
  if (e.title) {
    const t = h('div', 'e-title')
    if (e.url) { const a = h('a', 'link'); a.href = e.url; a.append(inline(e.title, { masked: true })); t.append(a) }
    else t.append(inline(e.title))
    main.append(t)
  }
  if (e.description) { const d = h('div', 'e-desc'); d.append(markdown(e.description, { masked: true })); main.append(d) }
  if (e.fields?.length) {
    const fs = h('div', 'e-fields')
    for (const f of e.fields) {
      const fe = h('div', 'e-field' + (f.inline ? ' inline' : ''))
      const nm = h('div', 'e-fname'); nm.append(inline(String(f.name ?? ''), { masked: true }))
      const val = h('div', 'e-fval'); val.append(markdown(String(f.value ?? ''), { masked: true }))
      fe.append(nm, val); fs.append(fe)
    }
    main.append(fs)
  }
  if (e.image?.url) main.append(imageEl(e.image.url, 'e-image', e.title))
  if (e.footer?.text || e.timestamp) {
    const f = h('div', 'e-foot')
    if (e.footer?.text) f.append(inline(e.footer.text))
    if (e.footer?.text && e.timestamp) f.append(h('span', '', '•'))
    if (e.timestamp) f.append(h('span', '', clockText(Date.parse(e.timestamp) || state.now)))
    main.append(f)
  }
  if (e.thumbnail?.url) grid.append(imageEl(e.thumbnail.url, 'e-thumb', e.title))
  box.append(grid)
  return box
}
const LINK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/></svg>'
function renderButton(b) {
  const style = b.style || 2
  const btn = h('div', `btn s${style}` + (b.disabled ? ' disabled' : ''))
  btn.setAttribute('role', 'button')
  if (b.custom_id) btn.dataset.customId = b.custom_id
  if (b.url) btn.dataset.url = b.url
  btn.dataset.label = b.label ?? ''
  if (b.emoji) btn.append(h('span', 'emo', b.emoji.id ? '■' : (b.emoji.name || '')))
  if (b.label !== undefined && b.label !== '') btn.append(h('span', 'lbl', b.label))
  if (style === 5) btn.insertAdjacentHTML('beforeend', LINK_SVG)
  return btn
}
function renderComponents(rows) {
  const wrap = document.createDocumentFragment()
  for (const row of rows || []) {
    const r = h('div', 'crow')
    for (const c of row.components || []) {
      if (c.type === 2) r.append(renderButton(c))
      else if (c.type === 3 || c.type >= 5 && c.type <= 8) {
        const s = h('div', 'select')
        s.append(h('span', '', c.placeholder || 'Select an option'), h('span', '', '▾'))
        r.append(s)
      } else window.__log.push({ unsupportedComponent: c.type })
    }
    wrap.append(r)
  }
  return wrap
}
function fillBody(msgBody, body) {
  const content = $('.content', msgBody), embeds = $('.embeds', msgBody), comps = $('.components', msgBody)
  content.replaceChildren(markdown(body?.content ?? ''))
  embeds.replaceChildren(...(body?.embeds || []).map(renderEmbed))
  comps.replaceChildren(renderComponents(body?.components))
  embeds.style.display = embeds.children.length ? '' : 'none'
  comps.style.display = comps.children.length ? '' : 'none'
}

// ---------------------------------------------------------------------------------------------- messages
const list = () => $('#list')
function scrollBottom(smooth = true) { const l = list(); l.scrollTo({ top: l.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }) }
async function imagesSettled(root, timeout = 2500) {
  const imgs = [...root.querySelectorAll('img')].filter(i => !i.complete)
  if (!imgs.length) return
  await Promise.race([
    Promise.all(imgs.map(i => new Promise(r => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }) }))),
    new Promise(r => setTimeout(r, timeout)),
  ])
}
function previewOf(rec) {
  if (!rec) return 'Original message was deleted'
  const b = rec.body
  const text = (rec.content ?? b?.content ?? '').replace(/\s+/g, ' ').trim()
  return text || b?.embeds?.[0]?.title || '(card)'
}
function plainText(s) { return String(s).replace(/<@[!&]?([^>\s]+)>/g, (_, id) => '@' + person(id).name) }

function buildMessage(opts) {
  // opts: {id, author, content, body, replyTo, attachments, ephemeralFor, grouped, at}
  const p = opts.author
  const el = h('div', 'msg' + (opts.grouped ? ' grouped' : '') + (opts.replyTo ? ' reply-msg' : '') + (opts.ephemeralFor ? ' eph' : ''))
  el.dataset.mid = opts.id
  el.append(avatar(p))
  const body = h('div', 'body')
  if (opts.replyTo !== undefined && opts.replyTo !== null) {
    const rr = state.msgs.get(opts.replyTo)
    const r = h('div', 'reply')
    if (rr) {
      r.append(avatar(rr.author), h('span', 'rname', '@' + rr.author.name))
      const t = h('span', 'rtext'); t.append(inline(plainText(previewOf(rr)).slice(0, 140))); r.append(t)
    } else r.append(h('span', 'rtext', 'Original message was deleted'))
    body.append(r)
  }
  if (!opts.grouped) {
    const head = h('div', 'head')
    const name = h('span', 'name', p.name)
    name.style.color = p.bot ? '#f2f3f5' : p.color
    head.append(name)
    if (p.bot) head.append(tag())
    head.append(h('time', '', `Today at ${clockText(opts.at)}`))
    body.append(head)
  }
  body.append(h('div', 'content'), h('div', 'attachments'), h('div', 'embeds'), h('div', 'components'))
  const att = $('.attachments', body)
  for (const a of opts.attachments || []) {
    const url = typeof a === 'string' ? a : a.url
    const name = typeof a === 'string' ? a.split('/').pop() : (a.filename || a.name || (a.url || '').split('/').pop())
    const isImg = (a && a.contentType && /^image\//.test(a.contentType)) || /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(url || '')
    if (isImg && url) att.append(imageEl(url, 'att-img', name))
    else att.append(h('div', 'chip', '📎 ' + (name || 'attachment')))
  }
  att.style.display = att.children.length ? '' : 'none'
  fillBody(body, opts.body || { content: opts.content })
  if (opts.ephemeralFor) {
    const n = h('div', 'eph-note')
    n.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>'
    const t = h('span'); t.append('Only you can see this · ', h('b', '', `(${opts.ephemeralFor.name})`))
    n.append(t, h('span', 'dismiss', 'Dismiss message'))
    body.append(n)
  }
  el.append(body)
  return el
}
function canGroup(author, rec) {
  const last = state.last
  if (!last || last.author.id !== author.id || last.ephemeral || rec.ephemeral || rec.replyTo) return false
  if (author.bot) return false
  return rec.at - last.at < 7 * 60000
}
async function appendMessage(rec) {
  const msgs = $('#msgs')
  rec.grouped = canGroup(rec.author, rec)
  const el = buildMessage({ ...rec, grouped: rec.grouped })
  el.classList.add('enter')
  msgs.append(el)
  rec.el = el
  state.msgs.set(rec.id, rec)
  state.last = rec
  scrollBottom()
  await imagesSettled(el)
  scrollBottom()
  return el
}

// ---------------------------------------------------------------------------------------------- chrome: typing, toast, cursor
function setTyping(label) {
  const t = $('#typing')
  if (!label) { t.classList.remove('on'); return }
  $('#typing-text').replaceChildren(h('b', '', label.name), ' ' + label.verb)
  t.classList.add('on')
}
// The bar shows a member who is typing first, else "Waymark is thinking…" while any job is active.
function refreshIndicator() {
  if (state.typingNow) setTyping(state.typingNow)
  else if (state.jobs.size) setTyping({ name: 'Waymark', verb: 'is thinking…' })
  else setTyping(null)
}
function setThinking(on) { state.thinking = on; if (!on) state.jobs.clear(); refreshIndicator() }
function setActive(id) {
  document.querySelectorAll('.mrow').forEach(r => r.classList.toggle('active', !!id && r.dataset.id === id))
}
function toast(p, parts) {
  const root = $('#toasts')
  const t = h('div', 'toast')
  t.append(avatar(p))
  for (const part of parts) {
    if (typeof part === 'string') t.append(h('span', 'act', part))
    else t.append(h('span', 'lab', part.label))
  }
  const nameEl = h('b', '', p.name); nameEl.style.color = p.bot ? '#fff' : p.color
  t.insertBefore(nameEl, t.children[1])
  root.append(t)
  while (root.children.length > 2) root.firstChild.remove()
  setTimeout(() => t.classList.add('out'), 2300 / SPEED)
  setTimeout(() => t.remove(), 2700 / SPEED)
}
async function moveCursorTo(target, dx = 0, dy = 0) {
  const c = $('#cursor')
  const r = target.getBoundingClientRect()
  c.style.transitionDuration = (0.65 / SPEED) + 's'
  c.style.left = (r.left + r.width * 0.55 + dx) + 'px'
  c.style.top = (r.top + r.height * 0.55 + dy) + 'px'
  await sleep(720)
}
function press(btn) {
  btn.classList.add('pressed', 'hl')
  const r = btn.getBoundingClientRect()
  const rip = h('span', 'ripple')
  const c = $('#cursor').getBoundingClientRect()
  rip.style.left = (c.left - r.left + 4) + 'px'; rip.style.top = (c.top - r.top + 3) + 'px'
  btn.append(rip)
  setTimeout(() => btn.classList.remove('pressed'), 220 / SPEED)
  setTimeout(() => { btn.classList.remove('hl'); rip.remove() }, 900 / SPEED)
}
async function bringIntoView(el) {
  const l = list(), lr = l.getBoundingClientRect(), r = el.getBoundingClientRect()
  if (r.top >= lr.top + 20 && r.bottom <= lr.bottom - 20) return
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  await sleep(700)
}
function findButton(ev) {
  const rec = state.msgs.get(ev.messageId)
  const scopes = rec?.el ? [rec.el, document] : [document]
  for (const s of scopes) {
    if (ev.customId) { const b = [...s.querySelectorAll('.btn[data-custom-id]')].find(x => x.dataset.customId === ev.customId); if (b) return b }
    if (ev.label) { const b = [...s.querySelectorAll('.btn')].reverse().find(x => x.dataset.label === ev.label && (s !== document || true)); if (b) return b }
  }
  return null
}

// ---------------------------------------------------------------------------------------------- modal
function inputsOf(modal) {
  const out = []
  for (const row of modal?.components || []) for (const c of row.components || []) if (c.type === 4 || c.custom_id) out.push(c)
  return out
}
function openModal(ev) {
  closeModal(true)
  const user = person(ev.userId)
  const modal = ev.modal || {}
  const root = $('#modal-root')
  const overlay = h('div', 'overlay')
  const dlg = h('div', 'dialog')
  dlg.append(h('div', 'dh', modal.title || 'Dialog'))
  dlg.append(h('div', 'dsub', `${user.name} · opened from a Waymark card`))
  const bodyEl = h('div', 'db')
  const inputs = new Map()
  for (const c of inputsOf(modal)) {
    const wrap = h('div')
    const lab = h('label', '', c.label || c.custom_id)
    if (c.required) lab.append(h('span', 'req', ' *'))
    const inp = h('div', 'inp' + (c.style === 2 ? ' area' : ' ph'))
    const pre = c.value || ''
    if (pre) inp.textContent = pre
    else if (c.placeholder) { inp.textContent = c.placeholder; inp.classList.add('ph') }
    else inp.classList.remove('ph')
    if (pre) inp.classList.remove('ph')
    else if (c.style === 2) inp.classList.add('ph')
    inp.dataset.placeholder = c.placeholder || ''
    wrap.append(lab, inp)
    bodyEl.append(wrap)
    inputs.set(c.custom_id, { el: inp, spec: c })
  }
  dlg.append(bodyEl)
  const foot = h('div', 'df')
  const cancel = h('div', 'btn ghost s2', 'Cancel')
  const submit = h('div', 'btn s1', 'Submit')
  submit.dataset.label = 'Submit'
  foot.append(cancel, submit)
  dlg.append(foot)
  overlay.append(dlg)
  root.append(overlay)
  state.modal = { overlay, inputs, submit, title: modal.title, user }
}
function closeModal(immediate) {
  const m = state.modal
  if (!m) return
  state.modal = null
  if (immediate) { m.overlay.remove(); return }
  m.overlay.classList.add('out')
  setTimeout(() => m.overlay.remove(), 300)
}
async function typeInto(entry, text) {
  const el = entry.el
  const chars = Array.from(text)
  el.classList.remove('ph'); el.classList.add('focus', 'caret')
  el.textContent = ''
  const total = clamp(chars.length * 45, 500, 1700)
  const steps = Math.min(chars.length, 50)
  for (let k = 1; k <= steps; k++) {
    el.textContent = chars.slice(0, Math.ceil(chars.length * k / steps)).join('')
    await sleep(total / steps)
  }
  el.classList.remove('focus', 'caret')
}

// ---------------------------------------------------------------------------------------------- playback
async function hook(ev, phase) {
  window.__log.push({ type: ev.type, phase })
  if (typeof window.__stepHook === 'function') await window.__stepHook(ev, phase)
}

// Deterministic jitter so a re-recording of the same transcript types the same way.
function rng(seed) { let x = 2166136261; for (const c of String(seed)) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return () => ((x = Math.imul(x ^ (x >>> 15), 2246822507) ^ Math.imul(x ^ (x >>> 13), 3266489909)) >>> 0) / 4294967296 }
function isViewer(p) { return !!VIEWER && !!p && (p.id === VIEWER || String(p.name).toLowerCase() === String(VIEWER).toLowerCase()) }
// Per-character delays for a human-ish pace: ~70 ms a key with jitter, longer after punctuation and at some word gaps,
// one short "thinking" stop in longer messages. Long messages are compressed so one message stays under ~9 s.
function typingPlan(chars, seed) {
  const r = rng(seed), d = []
  const hesitateAt = chars.length > 24 ? Math.floor(chars.length * (0.3 + r() * 0.4)) : -1
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i], prev = chars[i - 1]
    let ms = 55 + r() * 45
    if (/[,.!?;:，。！？；：、]/.test(prev || '')) ms += 180 + r() * 220
    else if (prev === ' ' && r() < 0.18) ms += 120 + r() * 200
    if (i === hesitateAt) { while (i < chars.length - 1 && chars[i] !== ' ') { d.push(55 + r() * 45); i++ } ms = 650 + r() * 500 }
    d.push(ms)
  }
  const total = d.reduce((a, b) => a + b, 0), cap = 9000
  return total > cap ? d.map(x => x * cap / total) : d
}
async function typeInComposer(p, text, seed) {
  const chars = Array.from(plainText(text).replace(/\s+/g, ' '))
  const plan = typingPlan(chars, seed ?? text)
  const r = rng('pre' + (seed ?? text))
  if (!isViewer(p)) {
    // Someone else: only the typing indicator, for about as long as they would take.
    await sleep(Math.min(plan.reduce((a, b) => a + b, 0), 6500) + 400 + r() * 500)
    return
  }
  const box = $('#composer-text')
  await sleep(350 + r() * 450)
  box.classList.remove('ph'); box.classList.add('caret'); box.textContent = ''
  for (let k = 0; k < chars.length; k++) {
    await sleep(plan[k])
    box.textContent = chars.slice(0, k + 1).join('')
  }
  await sleep(450 + r() * 300)
  box.classList.remove('caret'); box.textContent = 'Message #' + state.channelName; box.classList.add('ph')
}

async function handle(ev, ctx) {
  state.now = ctx.base + ev.t
  switch (ev.type) {
    case 'message': {
      const p = person(ev.authorId)
      setActive(p.id)
      // Discord does not show your own typing in the bar, only in your composer.
      if (!isViewer(p)) { state.typingNow = { name: p.name, verb: 'is typing…' }; refreshIndicator() }
      await typeInComposer(p, ev.content || '', ev.id)
      state.typingNow = null; refreshIndicator()
      await appendMessage({ id: ev.id, author: p, content: ev.content || '', replyTo: ev.replyTo ?? null, attachments: ev.attachments, at: state.now })
      break
    }
    case 'bot_post': {
      const bot = person(state.botId)
      setActive(null)
      if (!state.jobs.size) { state.typingNow = { name: 'Waymark', verb: 'is typing…' }; refreshIndicator(); await sleep(ctx.prevBot ? 350 : 800); state.typingNow = null; refreshIndicator() }
      await appendMessage({ id: ev.id, author: bot, body: ev.body, content: ev.body?.content, replyTo: ev.replyTo ?? null, at: state.now })
      break
    }
    case 'ephemeral': {
      const bot = person(state.botId), user = person(ev.userId)
      // Someone else's private reply never reaches the viewer's screen.
      if (VIEWER && !isViewer(user)) { state.hidden.add(ev.id); break }
      setActive(null)
      await sleep(350)
      await appendMessage({ id: ev.id, author: bot, body: ev.body, content: ev.body?.content, at: state.now, ephemeral: true, ephemeralFor: user })
      break
    }
    case 'bot_edit': {
      const rec = state.msgs.get(ev.id)
      if (!rec) { if (!state.hidden.has(ev.id)) window.__log.push({ missingEdit: ev.id }); break }
      await bringIntoView(rec.el)
      rec.body = ev.body
      fillBody($('.body', rec.el), ev.body)
      rec.el.classList.remove('flash'); void rec.el.offsetWidth; rec.el.classList.add('flash')
      await imagesSettled(rec.el)
      setTimeout(() => rec.el.classList.remove('flash'), 2100 / SPEED)
      await sleep(900)
      break
    }
    case 'click': {
      const p = person(ev.userId)
      setActive(p.id)
      const btn = state.hidden.has(ev.messageId) ? null : findButton(ev)
      const emo = btn?.querySelector('.emo')?.textContent
      const label = (emo ? emo + ' ' : '') + (ev.label || btn?.dataset.label || 'a button')
      if (btn) {
        await bringIntoView(btn)
        await moveCursorTo(btn)
        await hook(ev, 'hover')
        press(btn)
      }
      toast(p, ['clicked ', { label }])
      await sleep(650)
      await hook(ev, 'click')
      break
    }
    case 'modal_open': {
      const p = person(ev.userId)
      setActive(p.id)
      if (VIEWER && !isViewer(p)) { await sleep(300); break }
      openModal(ev)
      await sleep(900)
      break
    }
    case 'modal_submit': {
      const p = person(ev.userId)
      setActive(p.id)
      // Another member's dialog is on their screen, not the viewer's: show only that they submitted it.
      if (VIEWER && !isViewer(p)) { toast(p, ['submitted ', { label: ev.title || 'a form' }]); await sleep(900); break }
      if (!state.modal) openModal({ userId: ev.userId, modal: { title: 'Dialog', components: [{ type: 1, components: Object.keys(ev.fields || {}).map(k => ({ type: 4, custom_id: k, label: k, style: 1, required: true })) }] } })
      await sleep(400)
      const entries = [...state.modal.inputs.entries()]
      let k = 0
      for (const [key, value] of Object.entries(ev.fields || {})) {
        const entry = state.modal.inputs.get(key) || entries[k]?.[1]
        if (entry) await typeInto(entry, String(value))
        k++
      }
      await hook(ev, 'filled')
      await sleep(450)
      const submit = state.modal.submit
      await moveCursorTo(submit)
      press(submit)
      toast(p, ['submitted ', { label: state.modal.title || 'dialog' }])
      await sleep(450)
      closeModal(false)
      await sleep(350)
      break
    }
    case 'job': {
      const key = ev.jobId || ev.kind
      if (ev.state === 'queued' || ev.state === 'running') {
        const first = state.jobs.size === 0
        state.jobs.add(key); refreshIndicator()
        if (ev.state === 'running' && first) {
          // First job of a burst: show "thinking" long enough to read (1.5-2.5s), whatever the real duration was.
          await sleep(clamp(ctx.next ? ctx.next.t - ev.t : 2000, 1500, 2500))
          ctx.slept = true
        } else if (ev.state === 'running') await sleep(250)
        else await sleep(first ? 500 : 100)
      } else {
        state.jobs.delete(key); refreshIndicator()
        if (ev.state === 'failed') toast(person(state.botId), [`job ${ev.kind || ''} failed`])
      }
      break
    }
    default:
      window.__log.push({ unsupportedEvent: ev.type })
  }
}

function gapFor(ev, delta, ctx) {
  if (ctx.slept) return 0
  const cap = ev.type === 'message' ? 700 : ev.type === 'click' ? 900 : 1500
  return Math.min(delta, cap)
}

async function play(transcript) {
  const meta = transcript.meta || {}
  state.meta = meta
  state.tz = meta.trip?.timezone || 'UTC'
  state.botId = meta.bot?.id || 'bot'
  state.channelName = meta.channel?.name || 'channel'
  const colors = new Map()
  ;(meta.members || []).forEach((m, i) => {
    const color = PALETTE[i % PALETTE.length]
    state.members.set(m.id, { id: m.id, key: m.key, name: m.name || m.key || m.id, role: m.role, color })
    colors.set(m.id, color)
  })
  state.members.set(state.botId, { id: state.botId, name: meta.bot?.name || 'Waymark', bot: true, color: '#5865f2' })
  if (!VIEWER) VIEWER = meta.viewer || meta.members?.[0]?.name || null
  const me = [...state.members.values()].find(m => !m.bot && isViewer(m))
  if (me) {
    const av = avatar(me, 'sm'); av.id = 'me-av'; $('#me-av').replaceWith(av)
    $('.me-name').textContent = me.name; $('.me-sub').textContent = 'Online'
  }

  // Chrome
  $('#chan-name').textContent = state.channelName
  $('#chan-title').textContent = state.channelName
  $('#guild-name').textContent = meta.guild?.name || 'Server'
  $('#guild-icon').textContent = initialOf(meta.guild?.name || 'W')
  const trip = meta.trip
  if (trip) $('#chan-topic').textContent = `${trip.name} · ${trip.firstDate} → ${trip.lastDate} · ${trip.timezone}`
  $('#composer-text').textContent = 'Message #' + state.channelName
  const pv = meta.providers || {}
  const modelId = typeof pv.model === 'string' ? pv.model : pv.model?.id || pv.model?.name
  const bt = $('#banner-text')
  bt.textContent = 'Simulated chat channel · real Waymark server, OpenRouter models and Google Maps APIs' + (modelId ? ' · model: ' + modelId : '')
  bt.title = JSON.stringify(pv)
  const mem = $('#members')
  const humans = [...state.members.values()].filter(m => !m.bot)
  mem.append(h('h4', '', `Members — ${humans.length}`))
  for (const m of humans) {
    const row = h('div', 'mrow'); row.dataset.id = m.id
    row.append(avatar(m), h('span', '', m.name), h('i', 'st'))
    if (m.role && m.role !== 'member') row.append(h('span', 'role', m.role))
    mem.append(row)
  }
  mem.append(h('h4', '', 'App'))
  const brow = h('div', 'mrow'); brow.dataset.id = state.botId
  brow.append(avatar(person(state.botId)), h('span', '', 'Waymark'), tag(), h('i', 'st'))
  mem.append(brow)

  const base = typeof meta.startedAt === 'number' ? meta.startedAt : (Date.parse(meta.startedAt) || Date.now())
  state.now = base
  const msgs = $('#msgs')
  const intro = h('div', 'intro')
  intro.append(h('div', 'big', '#'), h('h1', '', 'Welcome to #' + state.channelName), h('p', '', `This is the start of the #${state.channelName} channel.`))
  msgs.append(intro)
  msgs.append(h('div', 'divider', dayText(base)))

  const events = (transcript.events || []).map((e, i) => ({ e, i })).sort((a, b) => (a.e.t - b.e.t) || (a.i - b.i)).map(x => x.e)
  await sleep(1400)
  let prev = events.length ? events[0].t : 0
  let prevType = null
  const ctx = { base, next: null, slept: false, prevBot: false }
  for (let k = 0; k < events.length; k++) {
    const ev = events[k]
    ctx.next = events[k + 1] || null
    const delta = Math.max(0, ev.t - prev); prev = ev.t
    await sleep(gapFor(ev, delta, ctx))
    ctx.slept = false
    ctx.prevBot = prevType === 'bot_post' || prevType === 'bot_edit' || prevType === 'ephemeral'
    await hook(ev, 'before')
    try { await handle(ev, ctx) } catch (err) { console.error(err); window.__log.push({ error: String(err), event: ev.type }) }
    prevType = ev.type
    await hook(ev, 'after')
  }
  setThinking(false); state.typingNow = null; refreshIndicator(); setActive(null)
  await sleep(1800)
  window.__done = true
}

async function main() {
  try {
    const res = await fetch(SRC, { cache: 'no-store' })
    if (!res.ok) throw new Error(`Cannot load ${SRC}: ${res.status}`)
    const transcript = await res.json()
    window.__transcript = transcript
    await play(transcript)
  } catch (err) {
    console.error(err)
    window.__error = String(err)
    document.body.append(Object.assign(h('div', '', 'Error: ' + err), { style: 'position:fixed;top:80px;left:90px;color:#ff8080;font-size:24px;z-index:99' }))
    window.__done = true
  }
}
main()
