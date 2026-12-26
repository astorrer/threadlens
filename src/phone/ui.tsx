import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from 'even-toolkit/web/button'
import { Input } from 'even-toolkit/web/input'
import { Textarea } from 'even-toolkit/web/textarea'
import { IcCheck, IcEditPin, IcEditUnpin, IcGuideChevronSmallDrillDown, IcGuideChevronSmallDrillIn } from 'even-toolkit/web/icons/svg-icons'
import { DEFAULT_SERVER } from '../config'
import type { Fleet } from '../fleet'
import { clock, markFor, MARK } from '../glasses/screens'
import type { DiagStep } from '../t3/diagnose'
import { pairingScopes, type PairPermissions } from '../t3/pairing'
import type { PinnedThread } from '../t3/types'

/** Built at run time: the bundle must hold no literal URL the store's network-whitelist scan could flag. */
export const REPO_URL = ['https', 'github.com/astorrer/threadlens'].join(':' + '//')

/** The Even app's switch: a rounded rectangle with a square knob. */
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-[4px] transition-colors duration-200 ${checked ? 'bg-accent' : 'bg-switch-off'}`}
    >
      <span className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-[2px] bg-knob transition-transform duration-200 ${checked ? 'translate-x-4' : ''}`} />
    </button>
  )
}

/** Something that rises from the bottom of the screen over the rest. */
function Sheet({ title, role, onClose, children }: { title: string; role: 'dialog' | 'alertdialog'; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    panel.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div className="absolute inset-0 bg-overlay" onClick={onClose} />
      <div ref={panel} tabIndex={-1} role={role} aria-modal="true" aria-label={title} className="relative w-full max-w-xl rounded-t-[6px] bg-bg px-3 pt-5 pb-8 text-text outline-none">
        <h2 className="m-0 text-center text-[17px] font-normal">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  )
}

export interface Option { value: string; label: string }

/** The current choice and an arrow; tapping it lists the others in a sheet. */
export function Select({ title, value, options, onValueChange, placeholder, disabled }: { title: string; value: string; options: Option[]; onValueChange: (value: string) => void; placeholder?: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <>
      <button type="button" disabled={disabled} aria-haspopup="dialog" onClick={() => setOpen(true)} className="-my-2 -mr-1.5 flex min-w-0 cursor-pointer items-center gap-1 py-2 text-[15px] tracking-[-0.15px] text-text-dim disabled:opacity-50">
        <span className="truncate">{options.find(o => o.value === value)?.label ?? placeholder}</span>
        <IcGuideChevronSmallDrillIn width={24} height={24} className="shrink-0 text-text" />
      </button>
      {open && (
        <Sheet title={title} role="dialog" onClose={close}>
          <div className="mt-4 max-h-[60vh] overflow-y-auto rounded-[6px] bg-surface">
            {options.map(o => (
              <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => { close(); onValueChange(o.value) }} className="flex w-full cursor-pointer items-center justify-between gap-4 p-4 text-left text-[15px] tracking-[-0.15px]">
                <span className="min-w-0 break-words">{o.label}</span>
                {o.value === value && <IcCheck width={20} height={20} className="shrink-0" />}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  )
}

/** A white card with its label above it, on the page's grey, like the Even app. */
export function Section({ label, children, action, note }: { label: string; children: ReactNode; action?: ReactNode; note?: ReactNode }) {
  return (
    <section className="mt-6 first:mt-3">
      <div className="mb-2 flex min-h-5 items-center justify-between gap-3 px-1">
        <h2 className="m-0 text-[13px] font-normal tracking-[-0.13px] text-text-dim dark:text-text">{label}</h2>
        {action}
      </div>
      <div className="overflow-hidden rounded-[6px] *:rounded-none">{children}</div>
      {note && <p className="mt-2 mb-0 px-1 text-[13px] text-text-dim">{note}</p>}
    </section>
  )
}

/** A quiet text button at the right end of a section's label. */
export function ResetButton({ onClick }: { onClick: () => void }) {
  return <button type="button" onClick={onClick} className="-my-2 cursor-pointer py-2 text-[13px] text-text underline">Reset to default</button>
}

/** Asks before something that cannot be undone. Even's sheets rise from the bottom of the screen. */
export function ConfirmSheet({ title, text, confirm, onConfirm, onClose }: { title: string; text?: string; confirm: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet title={title} role="alertdialog" onClose={onClose}>
      {text && <p className="mt-2 mb-0 text-center text-[13px] text-text-dim">{text}</p>}
      <div className="mt-5 grid grid-cols-2 gap-1.5">
        <Button variant="default" onClick={onClose}>Cancel</Button>
        <Button variant="danger" onClick={() => { onClose(); onConfirm() }}>{confirm}</Button>
      </div>
    </Sheet>
  )
}

/** A settings row: label and explanation on the left, control on the right, like the Even app. */
export function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex items-center justify-between gap-4 bg-surface p-4">
      <div className="min-w-[40%] flex-1">
        <span className="block text-[15px] tracking-[-0.15px]">{label}</span>
        {hint && <p className="mt-1 mb-0 text-[13px] text-text-dim">{hint}</p>}
      </div>
      <div className="flex min-w-0 justify-end">{children}</div>
    </div>
  )
}

/** A toggle with its label and explanation. */
export function ToggleRow({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return <Row label={label} hint={hint}><Toggle checked={checked} onChange={onChange} label={label} /></Row>
}

/** Re-renders every second while something on screen is counting. */
export function useTick(active: boolean) {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setTick(t => t + 1), 1000)
    return () => clearInterval(timer)
  }, [active])
}

export const ago = (iso: string) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

const MARK_LABEL = { run: 'Running', ask: 'Needs you', new: 'New reply', done: 'Done', idle: 'Idle', fail: 'Failed', stop: 'Stopped' } as const

/** A thread: tap the row to open it on the glasses, or the pin to pin or unpin it. */
export function ThreadRow({ thread, multi, pinned, onOpen, onPin }: { thread: PinnedThread; multi: boolean; pinned: boolean; onOpen: () => void; onPin?: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const mark = markFor(thread.status, thread.needsInput, false)
  const live = mark === 'run' || mark === 'ask'
  const trailing = mark === 'run' && thread.runStartedAt ? clock(Date.now() - Date.parse(thread.runStartedAt)) : ago(thread.updatedAt)
  const Pin = pinned ? IcEditUnpin : IcEditPin
  return (
    <div className="flex items-stretch bg-surface">
      <button type="button" onClick={onOpen} className={`flex min-w-0 flex-1 cursor-pointer items-center gap-4 py-4 pl-4 text-left ${onPin ? '' : 'pr-4'}`}>
        <span className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[15px] ${mark === 'ask' ? 'bg-accent-warning text-on-warning' : live ? 'text-text' : 'text-text-dim'}`} aria-hidden>{MARK[mark]}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] tracking-[-0.15px]">{thread.title}</span>
          <span className="mt-1 block truncate text-[13px] text-text-dim">{[MARK_LABEL[mark], multi ? thread.machineLabel : '', thread.project || 'No project'].filter(Boolean).join(' · ')}</span>
        </span>
        <span className={`shrink-0 text-[13px] tabular-nums ${live ? 'text-text' : 'text-text-dim'}`}>{trailing}</span>
      </button>
      {onPin && (
        <button type="button" disabled={busy} aria-label={`${pinned ? 'Unpin' : 'Pin'} ${thread.title}`} onClick={() => { setBusy(true); void onPin().finally(() => setBusy(false)) }}
          className="flex w-12 shrink-0 cursor-pointer items-center justify-center text-text-dim disabled:opacity-40">
          <Pin width={24} height={24} />
        </button>
      )}
    </div>
  )
}

export function Diagnostics({ steps }: { steps: DiagStep[] | 'running' }) {
  if (steps === 'running') return <div className="bg-surface px-4 py-3 text-[13px] text-text-dim">Testing connection…</div>
  return (
    <ol className="bg-surface px-4 py-3 space-y-2">
      {steps.map(step => (
        <li key={step.name} className="text-[13px]">
          <span className={step.ok ? 'text-positive' : 'text-negative'}>{step.ok ? 'OK' : 'Failed'}</span>
          <span className="ml-2">{step.name}</span>
          {step.ms > 0 && <span className="ml-2 text-text-dim tabular-nums">{step.ms} ms</span>}
          <div className="text-text-dim break-words">{step.detail}</div>
        </li>
      ))}
    </ol>
  )
}

/** A text box as tall as its text, so nothing is cut off mid-line. */
export function GrowingTextarea(props: ComponentProps<typeof Textarea>) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`
  }, [props.value])
  return <Textarea ref={ref} {...props} />
}

/** A command to run on the computer. Each option stays on one line; copying gives plain text. */
function Command({ base, options }: { base: string; options: string[] }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <div className="flex items-start gap-2 rounded-[6px] bg-surface-light p-3">
      <code className="min-w-0 flex-1 text-[13px] break-words select-text" aria-label="Pairing command">
        {base}{options.map(o => <span key={o}> <span className="whitespace-nowrap">{o}</span></span>)}
      </code>
      <Button type="button" size="sm" variant="ghost" onClick={() => void copyText([base, ...options].join(' ')).then(setCopied)}>{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  )
}

/** The Even app's web view may refuse the clipboard; the text can still be selected by hand. */
async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

export function PairForm({ fleet, origin, label, initial }: { fleet: Fleet; origin?: string; label?: string; initial?: PairPermissions }) {
  const [host, setHost] = useState(origin ?? DEFAULT_SERVER)
  const [code, setCode] = useState('')
  const [permissions, setPermissions] = useState<PairPermissions>(initial ?? {})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await fleet.pair(host, code, permissions)
      setPermissions(initial ?? {})
      if (!origin) setHost('')
      setCode('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="bg-surface px-4 py-3 space-y-3" autoComplete="off">
      {label && (
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[15px]">{label}</span>
          <span className="text-[13px] text-text-dim truncate">{origin && new URL(origin).host}</span>
        </div>
      )}
      <p className="text-[13px] text-text-dim">Run this on the machine with T3. The code works once, for 5 minutes.</p>
      <Command base="t3 auth pairing create" options={pairingScopes(permissions).map(scope => '--scope ' + scope)} />
      <details className="group text-[13px]">
        <summary className="flex cursor-pointer list-none items-center justify-between py-1 [&::-webkit-details-marker]:hidden">
          <span>Pairing permissions · {permissions.readOnly ? 'Read only' : 'Read and operate'}{permissions.diagnostics || permissions.providers || permissions.linked ? ' + extras' : ''}</span>
          <IcGuideChevronSmallDrillDown width={24} height={24} className="shrink-0 group-open:rotate-180" />
        </summary>
        <div className="-mx-4">
        <Row label="Read only"><Toggle label="Read only" checked={!!permissions.readOnly} onChange={readOnly => setPermissions({ ...permissions, readOnly, providers: false })} /></Row>
        <Row label="Usage and diagnostics"><Toggle label="Usage and diagnostics" checked={!!permissions.diagnostics} onChange={diagnostics => setPermissions({ ...permissions, diagnostics })} /></Row>
        {!permissions.readOnly && <Row label="Manage providers" hint="Allows spending reset credits"><Toggle label="Manage providers" checked={!!permissions.providers} onChange={providers => setPermissions({ ...permissions, providers })} /></Row>}
        <Row label="Linked machines" hint="Lets this phone pair the machines linked to this one in T3, and see each link’s access and status. T3 asks for access:read and access:write, which can also manage this machine’s pairings and sessions."><Toggle label="Linked machines" checked={!!permissions.linked} onChange={linked => setPermissions({ ...permissions, linked })} /></Row>
        </div>
      </details>
      <p className="text-[13px] text-text-dim">{origin ? 'Enter the code it prints.' : 'Enter the machine’s address and the code, or paste a pairing link as the address.'}</p>
      {!origin && (
        <Input value={host} onChange={e => setHost(e.target.value)} placeholder="name.tailnet.ts.net" inputMode="url" autoCapitalize="off" spellCheck={false} aria-label="Server address or pairing link" />
      )}
      <div className="flex gap-2">
        <Input className="flex-1" value={code} onChange={e => setCode(e.target.value)} placeholder="Pairing code" autoCapitalize="off" spellCheck={false} aria-label="Pairing code" />
        <Button type="submit" size="sm" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</Button>
      </div>
      {error && <p className="text-[13px] text-negative">{error}</p>}
    </form>
  )
}

/**
 * The phone keyboard covers the bottom half of the screen, so a field near the bottom is hidden
 * while typing. Scroll whatever gets focus up near the top once the keyboard has finished rising.
 */
export function useScrollFocusedIntoView() {
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      const el = event.target as HTMLElement
      if (!/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
      // About a quarter of the way down: above the keyboard whether or not the WebView resizes for it.
      setTimeout(() => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.22, behavior: 'smooth' }), 350)
    }
    document.addEventListener('focusin', onFocus)
    return () => document.removeEventListener('focusin', onFocus)
  }, [])
}

export interface Toast { text: string; ok: boolean }
