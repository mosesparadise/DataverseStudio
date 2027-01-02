import { useEffect, useRef, useState } from 'react'
import { Button, Input } from '@fluentui/react-components'
import {
  ArrowRight16Regular, CheckmarkCircle20Regular, Database24Regular, Dismiss20Regular,
  Dismiss16Regular, Globe20Regular, PersonDelete20Regular, PersonSwap20Regular, Search20Regular,
  ShieldCheckmark20Regular, Star20Filled, Star20Regular
} from '@fluentui/react-icons'
import type { Session, StudioProps } from './types'
import type { DestinationCommand, Destinations, StudioController } from './controller.ts'
import './desktopPicker.css'

type Props = { session: Session, connect: StudioProps['connect'], sample: boolean, controller: StudioController }
const filters = ['All', 'Favourites', 'Recent'] as const

export default function DesktopPicker({ session: { profiles, activeScope, generation }, connect, sample, controller }: Props) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<typeof filters[number]>('All')
  const [destinations, setDestinations] = useState<Destinations | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<'load' | 'forget' | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const filterBar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let mounted = true
    controller.manageDestinations({ action: 'list' }, generation)
      .then(result => { if (mounted) setDestinations(result) })
      .catch(() => { if (mounted) setError('load') })
      .finally(() => { if (mounted) setBusy(false) })
    return () => { mounted = false }
  }, [controller, generation])

  async function update(command: DestinationCommand) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const next = await controller.manageDestinations(command, generation)
      if (!next) return
      setDestinations(next)
      if ((filter === 'Favourites' && command.action === 'unfavourite') ||
          (filter === 'Recent' && command.action === 'removeRecent'))
        filterBar.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    } catch {
      setError(command.action === 'forget' ? 'forget' : 'load')
    } finally {
      setBusy(false)
    }
  }

  const favourites = new Set(destinations?.favourites)
  const recents = destinations?.recents ?? []
  const needle = search.trim().replace(/^https:\/\//i, '').replace(/\/$/, '').toLowerCase()
  const visible = profiles.filter(p =>
    (filter === 'All' || (filter === 'Favourites' ? favourites.has(p.profileKey) : recents.includes(p.profileKey))) &&
    [p.label, p.tenantLabel, p.profileKey].some(value => value.toLowerCase().includes(needle)))
    .sort((a, b) => filter === 'Recent' ? recents.indexOf(a.profileKey) - recents.indexOf(b.profileKey) :
      a.label.localeCompare(b.label) || a.tenantLabel.localeCompare(b.tenantLabel))
  const total = profiles.length
  const counts = { All: total, Favourites: favourites.size, Recent: recents.length }
  return <>
    <div className="dp-account">
      <p><ShieldCheckmark20Regular />Studio keeps favourites and the last five environments for this account until you exit.</p>
      <Button appearance="subtle" icon={<Globe20Regular />} title="Sign out and choose a different Microsoft directory"
        onClick={() => void controller.change(null, 'switchDirectory')}>Switch directory</Button>
      <Button appearance="subtle" icon={<PersonDelete20Regular />} onClick={() => dialog.current?.showModal()}>
        Forget account
      </Button>
    </div>
    <dialog ref={dialog} className="dp-forget" aria-labelledby="dp-forget-title" aria-describedby="dp-forget-note">
      <h2 id="dp-forget-title">Forget this account?</h2>
      <p id="dp-forget-note">Studio will clear this account’s favourites and recent environments in this directory, close the workspace and sign you out.
        {!sample && ' Your Microsoft browser session may stay signed in.'}</p>
      <div>
        <Button onClick={() => dialog.current?.close()}>Cancel</Button>
        <Button appearance="primary" disabled={busy} onClick={() => {
          dialog.current?.close()
          void update({ action: 'forget' })
        }}>Forget and sign out</Button>
      </div>
    </dialog>
    {error === 'forget' && <div className="ds-notice" role="alert">
      Studio could not confirm that the account was forgotten.
      <Button onClick={() => void controller.refresh()}>Check session</Button>
    </div>}
    {error === 'load' && <div className="ds-notice" role="alert">
      Studio could not update favourites and recent environments.
      <Button onClick={() => void update({ action: 'list' })}>Reload</Button>
    </div>}
    <section className="dp-picker" aria-label="Available environments">
      <div className="dp-toolbar">
        <div className="dp-filters" role="group" aria-label="Filter environments" ref={filterBar}>
          {filters.map(name => <button key={name} type="button" aria-pressed={name === filter} aria-label={name}
            disabled={name !== 'All' && !destinations} onClick={() => setFilter(name)}>
            {name}<span>{name === 'All' || destinations ? counts[name] : '…'}</span>
          </button>)}
        </div>
        <div className="ds-sr" role="status">
          <strong>{visible.length}{visible.length !== total && ' of ' + total}</strong>
          {sample ? ' sample environments' : total === 1 ? ' sandbox' : ' sandboxes'}
        </div>
        <Input type="search" aria-label="Search environments" placeholder={sample ? 'Search by name…' : 'Search by name or host…'}
          value={search} onChange={(_, data) => setSearch(data.value)}
          contentBefore={<Search20Regular />} contentAfter={search ?
            <Button aria-label="Clear search" appearance="transparent" size="small" icon={<Dismiss20Regular />}
              onClick={() => setSearch('')} /> : undefined} />
      </div>
      {visible.length ? <ul className="dp-rows" aria-busy={busy}>
        {visible.map(profile => {
          const { profileKey, label } = profile
          const favourite = favourites.has(profileKey)
          const starLabel = favourite ? 'Remove ' + label + ' from favourites' : 'Add ' + label + ' to favourites'
          const active = profileKey === activeScope?.profileKey
          const host = sample ? profile.tenantLabel : 'https://' + profile.tenantLabel
          return <li key={profileKey} className={active ? 'dp-active' : undefined}>
            <span className="ds-glyph"><Database24Regular /></span>
            <div className="dp-environment">
              <h2>{label}</h2>
              <span id={'host-' + profileKey}>{host}</span>
            </div>
            <div className="dp-shortcuts">
              {recents.includes(profileKey) && <Button size="small" appearance="subtle" icon={<Dismiss16Regular />}
                iconPosition="after" title="Remove from recent" aria-label={'Remove ' + label + ' from recent'}
                aria-describedby={'host-' + profileKey} disabledFocusable={busy}
                onClick={() => void update({ action: 'removeRecent', profileKey })}>Recent</Button>}
              {destinations && <Button appearance="subtle" className={favourite ? 'dp-starred' : undefined}
                icon={favourite ? <Star20Filled /> : <Star20Regular />} disabledFocusable={busy}
                aria-label={starLabel} title={favourite ? 'Remove from favourites' : 'Add to favourites'}
                aria-describedby={'host-' + profileKey}
                onClick={() => void update({ action: favourite ? 'unfavourite' : 'favourite', profileKey })} />}
            </div>
            {active ? <span className="ds-connected"><CheckmarkCircle20Regular />Connected</span> :
              <span className="ds-kind" data-kind={profile.environmentType}>{profile.environmentType}</span>}
            <Button className="dp-connect" appearance={active ? 'secondary' : 'primary'} iconPosition="after"
              icon={active ? <PersonSwap20Regular /> : <ArrowRight16Regular />}
              aria-label={(active ? 'Change account for ' : 'Connect to ') + label}
              aria-describedby={'host-' + profileKey}
              onClick={() => connect(profile)}>{active ? 'Change account' : 'Connect'}</Button>
          </li>
        })}
      </ul> : <div className="dp-no-match">
        <Search20Regular /><h2>{needle ? 'No matching environments' :
          filter === 'Favourites' ? 'No favourites yet' : 'No recent environments'}</h2>
        {!needle && <p>{filter === 'Favourites' ? 'Select the star beside an environment to add it here.' :
          'Connect to an environment to see it here.'}</p>}
        <Button onClick={() => { setSearch(''); setFilter('All') }}>Clear filters</Button>
      </div>}
    </section>
  </>
}
