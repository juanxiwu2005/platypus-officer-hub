/* Platypus Settings prototype kit. Wraps #content in the app frame, draws the proposed Settings navigation, the
   design-notes bar (for the owner) and the top-bar Test popover, and offers small helpers on window.K.
   Test popover contract: K.viewAs() returns { id, name, role, isPresident } (the president by default); a View as
   change dispatches window 'k-viewas' with that detail (once on load too, when a choice is saved in sessionStorage);
   Reset, Start fresh and Move clock dispatch window 'k-test-action' with { action, date? }. Fictional sample data only. */
{
  const P = {
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
    club: '<path d="M4 21V5l8-2 8 2v16"/><path d="M9 21v-5h6v5"/><path d="M8 9h.01M12 9h.01M16 9h.01"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14.5c2.3.2 4 1.8 4.5 4.5"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    flow: '<rect x="3" y="4" width="6" height="5" rx="1.5"/><rect x="15" y="4" width="6" height="5" rx="1.5"/><rect x="9" y="15" width="6" height="5" rx="1.5"/><path d="M6 9v3h12V9M12 12v3"/>',
    bell: '<path d="M6 16V11a6 6 0 1112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>',
    book: '<path d="M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2z"/><path d="M4 19V5"/><path d="M8 7h7"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.2-6 8-6s7 2 8 6"/>',
    flask: '<path d="M9 3h6M10 3v6L4.5 18.5A1.7 1.7 0 006 21h12a1.7 1.7 0 001.5-2.5L14 9V3"/><path d="M7 15h10"/>',
    cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    check: '<path d="M5 12l5 5L20 7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    link: '<path d="M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1"/><path d="M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/>',
    reset: '<path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8"/><path d="M3 3v5h5"/>',
    play: '<path d="M7 4l13 8-13 8z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    board: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
    star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
    phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  }
  const icon = (n, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const $ = (s, r = document) => r.querySelector(s)
  const $$ = (s, r = document) => [...r.querySelectorAll(s)]

  // The proposed Settings navigation (shared by every prototype).
  const NAV = [
    { g: 'Your club' },
    { id: 'start', label: 'Start here', icon: 'home' },
    { id: 'club', label: 'Club profile', icon: 'club' },
    { id: 'people', label: 'People & teams', icon: 'users' },
    { id: 'permissions', label: 'Permissions', icon: 'shield' },
    { g: 'How work runs' },
    { id: 'workflow', label: 'Event workflows', icon: 'flow' },
    { id: 'reminders', label: 'Reminders', icon: 'bell' },
    { g: 'Just you' },
    { id: 'me', label: 'My preferences', icon: 'user' },
  ]
  // Pages that live inside another entry: New officers is a view of People & teams. Testing is in the top bar.
  const NAV_PARENT = { onboarding: 'people' }
  const LINKS = /*LINKS*/{"start": "https://claude.ai/artifact/MsEWYiAcQTzjpx1y18xVwG", "club": "https://claude.ai/artifact/MsEWYiAcQTzjpx1y18xVwG#club", "permissions": "https://claude.ai/artifact/QQW1WcTNekJKwhmjLnELGv", "people": "https://claude.ai/artifact/GLJbHecFaXXZ1owigFqLaZ", "workflow": "https://claude.ai/artifact/BFFChGr1N3159dLMfAzM8k", "reminders": "https://claude.ai/artifact/NbiwSpGgJVeSC4Dt4BbR4E", "onboarding": "https://claude.ai/artifact/RBVdprWszBVxcDbGFWkGhT", "me": "https://claude.ai/artifact/JAe3FBsgi7D9RVkxeykme3", "testing": "https://claude.ai/artifact/EpW8TFYy32KFcHzGEadEYE", "new-event": "https://claude.ai/artifact/5seQgyQcvFaYnh2fnVP8VN", "plan": "https://claude.ai/artifact/K4BtF91W6TAjc8qvHw1voh"}/*END*/

  let toastTimer
  function toast(msg, undo) {
    let t = $('#k-toast')
    if (!t) { t = document.createElement('div'); t.id = 'k-toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t) }
    t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Undo</button>' : ''}`
    if (undo) t.querySelector('button').onclick = () => { undo(); t.classList.remove('show') }
    t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 4000)
  }

  /* ---- Test tools (top bar, preview builds only; DECISIONS §10) ---- */
  // The seats from SAMPLE.md. The vice president seat is open, so nobody can be viewed there.
  const SEATS = [
    { id: 'ar', name: 'Alex Rivera', role: 'President', ini: 'AR', isPresident: true },
    { id: 'vp', name: null, role: 'Vice president', ini: '', open: true },
    { id: 'mc', name: 'Maya Chen', role: 'Treasurer', ini: 'MC' },
    { id: 'jp', name: 'Jordan Patel', role: 'Events lead', ini: 'JP' },
    { id: 'pn', name: 'Priya Nair', role: 'Secretary', ini: 'PN' },
    { id: 'so', name: 'Sam Okafor', role: 'Marketing lead', ini: 'SO' },
  ]
  const ME = 'ar', VIEW_KEY = 'platypus-proto-view-as', CLOCK_KEY = 'platypus-proto-clock'
  const TODAY = '2026-12-04' // The prototype's fixed "real" date, so every page agrees.
  const store = {
    get(k) { try { return sessionStorage.getItem(k) } catch { return null } },
    set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v) } catch { /* storage blocked: keep it in memory */ } },
  }
  const seat = id => SEATS.find(p => p.id === id && !p.open)
  let viewId = seat(store.get(VIEW_KEY))?.id || ME
  let clock = /^\d{4}-\d{2}-\d{2}$/.test(store.get(CLOCK_KEY) || '') && store.get(CLOCK_KEY) > TODAY ? store.get(CLOCK_KEY) : TODAY
  const detailOf = id => { const p = seat(id) || seat(ME); return { id: p.id, name: p.name, role: p.role, isPresident: !!p.isPresident } }
  const viewAs = () => detailOf(viewId)
  const fmtDate = iso => new Date(iso + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).replace(/,/g, '')
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-') }
  const ACTIONS = {
    reset: { label: 'Reset demo data', d: 'Sample events, tasks and contacts. People and accounts stay.', go: 'Reset', ask: 'Reset to the sample data? A backup is saved first.', done: 'Demo data reset (prototype only)' },
    fresh: { label: 'Start fresh club', d: 'Empty events, tasks and contacts. People and accounts stay.', go: 'Empty club', ask: 'Remove all events, tasks and contacts? A backup is saved first.', done: 'Club emptied (prototype only)' },
  }

  function buildTest(body) {
    const wrap = document.createElement('div')
    wrap.className = 'k-testwrap'
    wrap.innerHTML = `<button type="button" class="k-testbtn" id="k-test" aria-haspopup="dialog" aria-expanded="false" aria-controls="k-test-pop">${icon('flask')}<span>Test</span></button>`
    $('.topbar .avatar').before(wrap)
    const pop = document.createElement('div')
    pop.className = 'k-pop'; pop.id = 'k-test-pop'; pop.hidden = true
    pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-labelledby', 'k-pop-title')
    body.append(pop)
    const asbar = document.createElement('div')
    asbar.className = 'k-asbar'; asbar.id = 'k-asbar'; asbar.setAttribute('role', 'status'); asbar.hidden = true
    $('.topbar').after(asbar)
    const btn = $('#k-test')
    let confirming = null

    function render() {
      const moved = clock > TODAY
      pop.innerHTML = `<div class="k-pop-head"><div><b id="k-pop-title">Test tools</b><div class="k-cap">Preview builds only</div></div>
          <button type="button" class="btn ghost k-x" data-k="close" aria-label="Close test tools">${icon('x')}</button></div>
        <div class="k-pop-sec" role="group" aria-labelledby="k-va-h"><div class="k-h" id="k-va-h">View as</div>
          <div class="k-seats">${SEATS.map(p => p.open
            ? `<div class="k-seat open"><span class="avatar" aria-hidden="true">${icon('user')}</span><span><span class="k-nm">Open seat</span><span class="k-rl">${esc(p.role)}</span></span></div>`
            : `<button type="button" class="k-seat" data-k-view="${p.id}" aria-pressed="${p.id === viewId}"><span class="avatar" aria-hidden="true">${esc(p.ini)}</span><span><span class="k-nm">${esc(p.name)}${p.id === ME ? ' <span class="pill accent">You</span>' : ''}</span><span class="k-rl">${esc(p.role)}</span></span>${p.id === viewId ? icon('check', 'i k-tick') : ''}</button>`).join('')}</div></div>
        <div class="k-pop-sec"><div class="k-h">Club data</div>
          ${['reset', 'fresh'].map(k => confirming === k
            ? `<div class="k-act k-confirm" role="group" aria-label="Confirm ${esc(ACTIONS[k].label)}"><div class="small">${esc(ACTIONS[k].ask)}</div>
                <div class="k-btns"><button type="button" class="btn sm" data-k="cancel">Cancel</button><button type="button" class="btn sm k-dangerfill" data-k-go="${k}">${esc(ACTIONS[k].go)}</button></div></div>`
            : `<div class="k-act"><div><div class="k-t">${esc(ACTIONS[k].label)}</div><div class="k-d">${esc(ACTIONS[k].d)}</div></div>
                <button type="button" class="btn sm danger" data-k-ask="${k}">${icon(k === 'reset' ? 'reset' : 'trash')}${k === 'reset' ? 'Reset' : 'Empty'}</button></div>`).join('')}
        </div>
        <div class="k-pop-sec"><div class="k-h">Clock</div>
          ${confirming && confirming.clock
            ? `<div class="k-act k-confirm" role="group" aria-label="Confirm move clock"><div class="small">Move the club date to <b>${esc(fmtDate(confirming.clock))}</b>? Reminders and late tasks act as if it were that day.</div>
                <div class="k-btns"><button type="button" class="btn sm" data-k="cancel">Cancel</button><button type="button" class="btn sm primary" data-k-go="clock">Move clock</button></div></div>`
            : `<div class="k-act k-clock"><label class="f"><span>Move clock to</span><input type="date" id="k-date" min="${addDays(clock, 1)}" value="${addDays(clock, 7)}"></label>
                <button type="button" class="btn sm" data-k-ask="clock">${icon('clock')}Move</button></div>`}
          <div class="k-d k-now">${moved ? `Club date: <b>${esc(fmtDate(clock))}</b> · <button type="button" class="link" data-k="today">Back to today</button>` : `Club date: ${esc(fmtDate(clock))} (today). Only forward.`}</div>
        </div>`
    }
    const focusFirst = () => (pop.querySelector('[data-k="cancel"]') || pop.querySelector('[aria-pressed="true"]') || pop.querySelector('button'))?.focus()
    function place() {
      const r = btn.getBoundingClientRect(), vw = document.documentElement.clientWidth || window.innerWidth
      pop.style.top = (r.bottom + window.scrollY + 8) + 'px'
      pop.style.right = Math.max(8, vw - r.right) + 'px'
    }
    function open() { confirming = null; render(); pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); place(); focusFirst() }
    function close(refocus) { if (pop.hidden) return; pop.hidden = true; confirming = null; btn.setAttribute('aria-expanded', 'false'); if (refocus) btn.focus() }
    function rerender() { render(); focusFirst() }

    function applyView(id, quiet, silent) {
      const prev = viewId
      viewId = seat(id)?.id || ME
      store.set(VIEW_KEY, viewId === ME ? null : viewId)
      const p = seat(viewId), me = viewId === ME
      asbar.hidden = me
      asbar.innerHTML = me ? '' : `${icon('eye')}<span>Viewing as <b>${esc(p.name)}</b> (${esc(p.role)})</span><span aria-hidden="true">·</span><button type="button" class="link" data-k="back">Back to me</button>`
      const av = $('.topbar .avatar')
      av.textContent = p.ini; av.title = p.name + ', ' + p.role; av.classList.toggle('k-other', !me)
      btn.classList.toggle('on', !me)
      if (!pop.hidden) render()
      if (!silent) window.dispatchEvent(new CustomEvent('k-viewas', { detail: detailOf(viewId) }))
      if (!quiet) toast(me ? 'Back to your own view' : 'Viewing as ' + p.name, prev === viewId ? null : () => applyView(prev, true))
    }
    asbar.addEventListener('click', e => { if (e.target.closest('[data-k="back"]')) { applyView(ME); btn.focus() } })

    btn.onclick = () => pop.hidden ? open() : close(true)
    pop.addEventListener('click', e => {
      const t = e.target.closest('button'); if (!t) return
      if (t.dataset.k === 'close') return close(true)
      if (t.dataset.kView) { applyView(t.dataset.kView); return pop.querySelector(`[data-k-view="${viewId}"]`)?.focus() }
      if (t.dataset.k === 'cancel') { confirming = null; return rerender() }
      if (t.dataset.kAsk === 'clock') {
        const v = $('#k-date').value
        if (!v || v <= clock) { toast('Pick a date after ' + fmtDate(clock)); return $('#k-date').focus() }
        confirming = { clock: v }; return rerender()
      }
      if (t.dataset.kAsk) { confirming = t.dataset.kAsk; return rerender() }
      if (t.dataset.kGo === 'clock') {
        const prev = clock; clock = confirming.clock; store.set(CLOCK_KEY, clock); confirming = null; rerender()
        window.dispatchEvent(new CustomEvent('k-test-action', { detail: { action: 'clock', date: clock } }))
        return toast('Club date moved to ' + fmtDate(clock) + ' (prototype only)', () => { clock = prev; store.set(CLOCK_KEY, prev === TODAY ? null : prev); if (!pop.hidden) render() })
      }
      if (t.dataset.kGo) {
        const a = t.dataset.kGo; confirming = null; rerender()
        window.dispatchEvent(new CustomEvent('k-test-action', { detail: { action: a } }))
        return toast(ACTIONS[a].done)
      }
      if (t.dataset.k === 'today') {
        const prev = clock; clock = TODAY; store.set(CLOCK_KEY, null); rerender()
        window.dispatchEvent(new CustomEvent('k-test-action', { detail: { action: 'clock', date: clock } }))
        toast('Back to today', () => { clock = prev; store.set(CLOCK_KEY, prev); if (!pop.hidden) render() })
      }
    })
    pop.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (confirming) { confirming = null; rerender() } else close(true)
    })
    // composedPath() still holds the popover when a click re-rendered it and removed the clicked button.
    document.addEventListener('click', e => { if (!pop.hidden && !e.composedPath().some(n => n === pop || n === wrap)) close(false) })
    wrap.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); close(true) } })
    document.addEventListener('focusin', e => { if (!pop.hidden && !pop.contains(e.target) && !wrap.contains(e.target)) close(false) })
    window.addEventListener('resize', () => { if (!pop.hidden) place() })

    if (viewId !== ME) {
      applyView(viewId, true, true) // Restore the banner and avatar now; dispatch once, after the page's own load handlers have run.
      setTimeout(() => window.dispatchEvent(new CustomEvent('k-viewas', { detail: viewAs() })), 0)
    }
    return { open, close }
  }

  let test
  function build() {
    const body = document.body, active = body.dataset.active || '', title = body.dataset.proto || document.title
    const navActive = NAV_PARENT[active] || active
    const content = $('#content'), notes = $('#notes')
    const bar = document.createElement('div')
    bar.className = 'proto-bar'
    bar.innerHTML = `<b>Prototype · ${esc(title)}</b><span>Preview 24 Settings redesign · all sample data is fictional</span><span class="sp"></span>${LINKS.plan ? `<a href="${esc(LINKS.plan)}" target="_top" style="color:inherit">Full plan</a>` : ''}
      <button type="button" id="k-notes" aria-pressed="false" aria-controls="k-notes-panel">Design notes</button>
      <button type="button" id="k-hints" aria-pressed="true">Markers</button>`
    const panel = document.createElement('div')
    panel.className = 'notes'; panel.id = 'k-notes-panel'
    panel.innerHTML = notes ? notes.innerHTML : ''
    const top = document.createElement('header')
    top.className = 'topbar'
    top.innerHTML = `<div class="brand"><span class="logo">${icon('star')}</span><b>Platypus</b></div><span class="pill">Desert Founders Society</span><span class="sp"></span>${body.dataset.topbar || ''}<span class="avatar" title="Alex Rivera, President">AR</span>`
    const shell = document.createElement('div')
    shell.className = 'shell'
    const app = [['Reminders', 'bell'], ['Plan', 'calendar'], ['Team', 'users'], ['Playbook', 'book']]
    const cur = id => id === navActive ? ' aria-current="page"' : ''
    shell.innerHTML = `<nav class="appnav" aria-label="App">${app.map(([l, i]) => `<a href="#" data-k-app>${icon(i)}${l}</a>`).join('')}<div class="gap"></div><a href="#" aria-current="page">${icon('cog')}Settings</a></nav>
      <div class="settings"><nav class="snav" aria-label="Settings sections">${NAV.map(n => n.g ? `<div class="g">${esc(n.g)}</div>` :
        (LINKS[n.id] && n.id !== active && !(active === 'start' && n.id === 'club') && !(active === 'club' && n.id === 'start')
          ? `<a href="${esc(LINKS[n.id])}" target="_top" data-k-link="${n.id}"${cur(n.id)}>${icon(n.icon)}${esc(n.label)}</a>`
          : `<button type="button" data-k-tab="${n.id}"${cur(n.id)}>${icon(n.icon)}${esc(n.label)}</button>`)).join('')}</nav><div id="k-slot"></div></div>`
    body.prepend(bar, panel, top, shell)
    $('#k-slot').replaceWith(content)
    if (notes) notes.remove()
    $('#k-notes').onclick = e => { const on = panel.classList.toggle('open'); e.currentTarget.setAttribute('aria-pressed', on) }
    $('#k-hints').onclick = e => { const off = body.classList.toggle('hide-hints'); e.currentTarget.setAttribute('aria-pressed', !off) }
    $$('[data-k-tab]').forEach(b => b.onclick = () => {
      const id = b.dataset.kTab
      if (id === active) return
      toast('"' + (NAV.find(n => n.id === id)?.label || id) + '" has its own prototype; see the links in the plan document')
    })
    $$('[data-k-app]').forEach(a => a.onclick = e => { e.preventDefault(); toast('The prototype only covers Settings') })
    if (body.dataset.notesOpen === 'true') $('#k-notes').click()
    test = buildTest(body)
  }

  // K.testTools.open() opens the Test popover (used by the testing/ page). It waits a tick so the click that asked
  // for it does not reach the outside-click handler and close it again.
  const testTools = { open: () => setTimeout(() => test?.open(), 0), close: () => test?.close(true) }

  window.K = { icon, esc, $, $$, toast, viewAs, seats: SEATS.map(p => ({ ...p })), testTools }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build()
}
