import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Studio } from './Studio'
import { StudioController } from './controller.ts'
import { safeMessage } from './session.ts'

const root = createRoot(document.getElementById('root')!)
const channel = new BroadcastChannel('studio-session-v1')
const controller = new StudioController({
  render: snapshot => {
    // Remount the entire subtree on rotation, including local filter/input state.
    flushSync(() => root.render(
      <Studio controller={controller} key={snapshot.session?.generation ?? snapshot.state} {...snapshot}
        refresh={() => void controller.refresh()}
        connect={profile => void controller.change(profile)}
        disconnect={() => void controller.change(null)} />
    ))
  },
  request: (url, options) => fetch(url, options),
  navigate: () => location.replace('/auth/continue'),
  invalidate: generation => channel.postMessage(generation ? { expired: generation } : 'invalidate')
})

channel.onmessage = event => {
  if (event.data === 'invalidate') controller.revoke()
  else if (typeof event.data?.expired === 'string') controller.invalidateGeneration(event.data.expired)
}
window.addEventListener('pagehide', () => controller.suspend())
window.addEventListener('pageshow', event => { if (event.persisted) void controller.refresh() })
window.addEventListener('popstate', () => void controller.refresh())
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
if (location.hash || location.search) history.replaceState(null, '', '/')
void controller.refresh(callback ? safeMessage(callback[1]) : null)
