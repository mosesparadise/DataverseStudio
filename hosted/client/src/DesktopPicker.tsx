import { useState } from 'react'
import { Button, Input } from '@fluentui/react-components'
import {
  ArrowRight16Regular, CheckmarkCircle20Regular, Database24Regular, Dismiss20Regular,
  PersonSwap20Regular, Search20Regular, ShieldCheckmark20Regular
} from '@fluentui/react-icons'
import type { Session, StudioProps } from './types'
import './desktopPicker.css'

type Props = { session: Session, connect: StudioProps['connect'], sample: boolean }

export default function DesktopPicker({ session: { profiles, activeScope }, connect, sample }: Props) {
  const [search, setSearch] = useState('')
  const needle = search.trim().replace(/^https:\/\//i, '').replace(/\/$/, '').toLowerCase()
  const visible = profiles.filter(p =>
    [p.label, p.tenantLabel, p.profileKey].some(value => value.toLowerCase().includes(needle)))
    .sort((a, b) => a.label.localeCompare(b.label) || a.tenantLabel.localeCompare(b.tenantLabel))
  const total = profiles.length
  return <>
    <section className="dp-picker" aria-label="Available environments">
      <div className="dp-toolbar">
        <div role="status">
          <strong>{visible.length}{visible.length !== total && ' of ' + total}</strong>
          {sample ? ' sample environments' : total === 1 ? ' sandbox' : ' sandboxes'}
        </div>
        <Input type="search" aria-label="Search environments" placeholder={sample ? 'Search by name…' : 'Search by name or host…'}
          value={search} onChange={(_, data) => setSearch(data.value)}
          contentBefore={<Search20Regular />} contentAfter={search ?
            <Button aria-label="Clear search" appearance="transparent" size="small" icon={<Dismiss20Regular />}
              onClick={() => setSearch('')} /> : undefined} />
      </div>
      {visible.length ? <ul className="dp-rows">
        {visible.map(profile => {
          const active = profile.profileKey === activeScope?.profileKey
          const host = sample ? profile.tenantLabel : 'https://' + profile.tenantLabel
          return <li key={profile.profileKey} className={active ? 'dp-active' : undefined}>
            <span className="ds-glyph"><Database24Regular /></span>
            <div className="dp-environment">
              <h2>{profile.label}</h2>
              <span id={'host-' + profile.profileKey}>{host}</span>
            </div>
            {active ? <span className="ds-connected"><CheckmarkCircle20Regular />Connected</span> :
              <span className="ds-kind" data-kind={profile.environmentType}>{profile.environmentType}</span>}
            <Button appearance={active ? 'secondary' : 'primary'} iconPosition="after"
              icon={active ? <PersonSwap20Regular /> : <ArrowRight16Regular />}
              aria-label={(active ? 'Change account for ' : 'Connect to ') + profile.label}
              aria-describedby={'host-' + profile.profileKey}
              onClick={() => connect(profile)}>{active ? 'Change account' : 'Connect'}</Button>
          </li>
        })}
      </ul> : <div className="dp-no-match">
        <Search20Regular /><h2>No matching environments</h2>
        <Button onClick={() => setSearch('')}>Clear filters</Button>
      </div>}
    </section>
    {!activeScope && !sample && <p className="dp-directory-note">
      <ShieldCheckmark20Regular />Missing a sandbox? Sign out to choose another account or use an environment URL for guest access.
    </p>}
  </>
}
