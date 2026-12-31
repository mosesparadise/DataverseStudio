import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Studio } from './Studio'
import { StudioController } from './controller.ts'
import { desktopRequestOptions } from './desktopConnection.ts'
import { safeMessage } from './session.ts'

import { parseLink, type TraceTarget } from './links.ts'

let pending: TraceTarget | null | undefined
function consumeFragment() {
  pending = location.hash.startsWith('#trace') ? parseLink(location.origin, location.href) : undefined
  if (location.hash || location.search) history.replaceState(null, '', '/')
}
const root = createRoot(document.getElementById('root')!)
const channel = new BroadcastChannel('studio-session-v1')
const controller = new StudioController({
  render: snapshot => {
    const initialLink = snapshot.state === 'loading' ? undefined : pending
    if (snapshot.state !== 'loading') pending = undefined
    // Remount the entire subtree on rotation, including local filter/input state.
    flushSync(() => root.render(
      <Studio initialLink={initialLink} controller={controller} key={snapshot.session?.generation ?? snapshot.state} {...snapshot}
        refresh={() => void controller.refresh()}
        connect={profile => void controller.change(profile)}
        disconnect={() => void controller.change(null)} />
    ))
  },
  desktop: import.meta.env.MODE === 'desktop',
  request: (url, options) => fetch(url, import.meta.env.MODE === 'desktop' ? desktopRequestOptions(options) : options),
  navigate: () => location.replace('/auth/continue'),
  invalidate: generation => channel.postMessage(generation ? { expired: generation } : 'invalidate')
})

channel.onmessage = event => {
  if (event.data === 'invalidate') controller.revoke()
  else if (typeof event.data?.expired === 'string') controller.invalidateGeneration(event.data.expired)
}
window.addEventListener('pagehide', () => controller.suspend())
window.addEventListener('pageshow', event => { if (event.persisted) void controller.refresh() })
window.addEventListener('popstate', () => {
  consumeFragment()
  void controller.refresh()
})
window.addEventListener('hashchange', () => {
  if (!location.hash.startsWith('#trace')) return
  consumeFragment()
  void controller.refresh()
})
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void controller.check()
})
window.addEventListener('focus', () => void controller.check())
// Recheck visible investigations even if the operator never moves focus.
// The controller skips untouched sessions and shares overlapping checks.
window.setInterval(() => {
  if (!document.hidden) void controller.check('periodic')
}, 30_000)

const callback = location.hash.match(/^#connection-([a-z_]+)$/)
consumeFragment()
void controller.refresh(callback ? safeMessage(callback[1]) : null)
