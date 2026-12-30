(() => {
  const modes = {
    normal: ['Full preview', 'Sales UAT and Service QA'],
    limited: ['Summary only', 'Sales UAT without text access'],
    signedout: ['Signed out', 'Simulate the sign-in flow'],
    denied: ['Access denied', 'No trace permission on connect'],
    mismatch: ['Wrong organization', 'Identity check fails on connect'],
    throttle: ['Throttled', 'One 429 on the next search'],
    slow: ['Slow pages', 'Try cancel and resume'],
    partial: ['Partial results', 'Incomplete stock exception check'],
    original: ['Original fixtures', '10 Sales rows and 2 Service rows']
  }
  const mode = Object.hasOwn(modes, document.body.dataset.mode) ? document.body.dataset.mode : 'normal'
  const scenarios = [
    ['Stock correlation', 'correlationId', 'c87dd1f8-2da3-4a71-a276-da5d1151a640', 'Open the waterfall. Follow four executions across three requests and inspect the operation tree.'],
    ['Trace D', 'traceLogId', 'f60d32c2-d769-4d2e-ac57-9d37f1157d0d', 'Open ValidateAllocation at depth 3. Read the sample trace and exception. Expand a field to review the details.'],
    ['Compare correlations', 'requestId', '670bf626-5d23-4286-a809-8a93f6f7e795', 'One request spans two correlations. Bookmark an execution in each group, then compare them in Bookmarks.'],
    ['Catalog analytics', 'createdOn', 'Catalog.NormalizeSku', 'Open Analytics, change the trend measure and drill into matching executions.'],
    ['Missing correlation IDs', 'createdOn', 'Tie.', 'Compare the two separate results. Zero duration and unknown duration have different meanings.'],
    ['Ambiguous callers','createdOn','Billing.CalculateTax','Compare possible callers at the same depth. Unverified clock precision keeps caller inference disabled.'],
    ['Incomplete timing','createdOn','Finance.CheckCredit','Check how the waterfall handles a missing start time.'],
    ['Asynchronous execution','createdOn','Marketing.SendNotice','Compare execution modes and the request boundaries in the operation tree.']
  ]
  const bar = document.createElement('nav')
  bar.id = 'lab-bar'
  bar.setAttribute('aria-label', 'Preview tools')
  bar.innerHTML = `<strong>Synthetic preview</strong><span>${modes[mode][0]}</span>
    <button aria-haspopup="dialog" aria-controls="lab-guide">Test scenarios</button>
    <a href="/rollout" target="_blank" rel="noopener noreferrer">Rollout dashboard <span aria-hidden="true">→</span></a>`
  const guide = document.createElement('dialog')
  guide.id = 'lab-guide'
  guide.setAttribute('aria-labelledby', 'lab-title')
  guide.innerHTML = `<header><div><small>Synthetic preview · ${modes[mode][0]}</small>
    <h2 id="lab-title">Test scenarios</h2></div><div><button id="lab-modes">Preview modes</button> <button autofocus>Close</button></div></header>
    <section>
      <p>Connect to Sales UAT and open Trace Explorer. All identities, permissions and data are simulated. Use fictional values only.</p>
      <p class="lab-tip">${mode === 'original'
        ? 'Set Custom range to 29 Dec 2026, 09:00–10:00 UTC. The end is excluded. Expect five matches.'
        : 'Dates refresh when you choose a mode. Start with Last hour or widen to Last 24 hours for older rows.'} Exact ID searches cover all dates.</p>
      <h3>Guided searches</h3><p role="status"></p>
      ${scenarios.map(([title, kind, value, text], i) => `<article><div>
        <strong>${title}</strong> · ${({correlationId:'Correlation ID', traceLogId:'Trace log ID', requestId:'Request ID', createdOn:'Class prefix'})[kind]}
        <code>${value}</code><p>${text}</p></div>
        <button data-search="${i}" aria-label="Run ${title}">Run</button></article>`).join('')}
      <p class="lab-tip"><b>Wingtip exercise</b> · Switch to Service QA and rerun the stock correlation. Only IssueTicket and CheckBooking should appear. Return to Sales UAT for the other examples.</p>
      <p><b>Saved views</b> · Save a search and reopen it to rerun the criteria. Bookmarks keep selected evidence in this tab.</p>
      <h3>Choose a preview mode</h3>
      <p>Each choice resets this isolated session and returns you to Environments. Reconnect to continue. Original fixtures omit the catalog import.</p>
      <form action="/lab" method="post">${Object.entries(modes).map(([key, [title, text]]) =>
        `<button name="mode" value="${key}" ${key === mode ? 'aria-current="true"' : ''}><b>${title}</b><span>${text}</span></button>`).join('')}</form>
    </section>`
  document.body.prepend(bar)
  document.body.append(guide)
  new ResizeObserver(() => document.documentElement.style.setProperty('--lab-height', bar.offsetHeight + 'px')).observe(bar)
  const status = guide.querySelector('[role=status]')
  guide.querySelector('form').addEventListener('submit',async event=>{
    event.preventDefault()
    const form = event.currentTarget
    const chosen=event.submitter.value
    if (!Object.hasOwn(modes,chosen)) return
    form.querySelectorAll('button').forEach(b=>b.disabled=true)
    try {
      const reply=await fetch('/lab',{method:'POST',body:new URLSearchParams({mode:chosen}),credentials:'same-origin'})
      if(!reply.ok) throw Error('mode')
      new BroadcastChannel('studio-session-v1').postMessage('invalidate')
      location.replace('/')
    } catch {
      form.querySelectorAll('button').forEach(b=>b.disabled=false)
      status.textContent='Mode unavailable. Try again.'
      status.scrollIntoView({block:'center'})
    }
  })
  guide.querySelector('#lab-modes').onclick=()=>guide.querySelector('form').scrollIntoView({block:'end'})
  const getForm = () => document.querySelector('.te-form > form')
  function blocked(index) {
    const form = getForm()
    return !form || form.querySelector('fieldset').disabled || (index >= 3 && index !== 4 && mode === 'original') ||
      (index !== 0 && /wingtip|service qa/i.test(document.querySelector('.ds-summary')?.textContent || ''))
  }
  bar.querySelector('button').onclick = () => {
    guide.querySelectorAll('[data-search]').forEach(button => button.disabled = blocked(+button.dataset.search))
    status.textContent = blocked(0) ? 'Run becomes available when Trace Explorer is ready.' : 'Run replaces the current search and filters.'
    guide.showModal()
    guide.scrollTop = 0
  }
  guide.querySelector('header button[autofocus]').onclick = () => guide.close()
  function change(control, value) {
    const select = control instanceof HTMLSelectElement
    const proto = select ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(control, value)
    control.dispatchEvent(new Event(select ? 'change' : 'input', { bubbles: true }))
  }
  guide.querySelectorAll('[data-search]').forEach(button => button.onclick = async () => {
    const index = +button.dataset.search
    if (blocked(index)) return
    const [, kind, value] = scenarios[index]
    const form = getForm()
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    change(form.querySelector('.te-tools select'), kind)
    await frame()
    if (!guide.open || form !== getForm() || blocked(index)) return
    if (kind === 'createdOn') {
      change(form.querySelectorAll('.te-tools select')[1], mode === 'original' ? 'custom' : '1440')
      await frame()
      if (!guide.open || form !== getForm() || blocked(index)) return
      if (mode === 'original') {
        change(form.elements.from, '2026-12-29T09:00')
        change(form.elements.to, '2026-12-29T10:00')
      }
      change(form.elements.classPrefix, value)
    } else change(form.elements.identifier, value)
    await frame()
    if (!guide.open || form !== getForm() || blocked(index)) return
    guide.close()
    form.querySelector('button[type=submit]').focus()
    form.requestSubmit()
  })
})()
