import { useRef } from 'react'

type Props = {
  label: string
  value: number
  min: number
  max: number
  horizontal?: boolean
  onChange: (value: number) => void
}

// The handle controls the pane before it. Pointer and keyboard changes share
// the same bounds, including when a smaller viewport replaces a large one.
export function Divider({ label, value, min, max, horizontal = false, onChange }: Props) {
  const drag = useRef<{ start: number, initial: number, pointer: number } | null>(null)
  const bound = (v: number) => Math.max(min, Math.min(Math.round(v), max))
  const coordinate = (event: { clientX: number, clientY: number }) => horizontal ? event.clientY : event.clientX
  return <div className="iv-divider" tabIndex={0} role="separator" aria-label={label}
    aria-orientation={horizontal ? 'horizontal' : 'vertical'}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={bound(value)} aria-valuetext={bound(value) + ' pixels'}
    onKeyDown={e => {
      const step = e.shiftKey ? 40 : 10
      let next = value
      if (e.key === 'Home') next = min
      else if (e.key === 'End') next = max
      else if (e.key === (horizontal ? 'ArrowUp' : 'ArrowLeft')) next -= step
      else if (e.key === (horizontal ? 'ArrowDown' : 'ArrowRight')) next += step
      else return
      e.preventDefault()
      onChange(bound(next))
    }}
    onPointerDown={e => {
      if (e.button !== 0 || !e.isPrimary) return
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { start: coordinate(e), initial: value, pointer: e.pointerId }
    }}
    onPointerMove={e => {
      const active = drag.current
      if (active && active.pointer === e.pointerId) onChange(bound(active.initial + coordinate(e) - active.start))
    }}
    onLostPointerCapture={() => { drag.current = null }}
    onDoubleClick={() => onChange(bound((min + max) / 2))} />
}
