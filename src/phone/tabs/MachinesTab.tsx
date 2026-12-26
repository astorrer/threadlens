import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from 'even-toolkit/web/button'
import { ListItem } from 'even-toolkit/web/list-item'
import { StatusDot } from 'even-toolkit/web/status-dot'
import { IcGuideChevronSmallDrillDown } from 'even-toolkit/web/icons/svg-icons'
import { CANDIDATE_ORIGINS } from '../../config'
import type { ConnectOffer, Fleet, FleetState, FoundMachine, LinkedMachine } from '../../fleet'
import type { DiagStep } from '../../t3/diagnose'
import { newThreadFor, projectOn, RUNTIME_MODES, sameModel, type RuntimeMode } from '../../settings'
import { DEMO_ID } from '../../t3/demo'
import { SCRATCH } from '../../t3/launch'
import type { ServerConfig } from '../../t3/serverConfig'
import { ConfirmSheet, Diagnostics, PairForm, Row, Section, Select, ToggleRow } from '../ui'

/** What a new thread started from the glasses on this machine begins with. */
function NewThreadDefaults({ fleet, state, machineId }: { fleet: Fleet; state: FleetState; machineId: string }) {
  const machine = fleet.machine(machineId)
  const s = newThreadFor(state.settings, machineId)
  const [config, setConfig] = useState<ServerConfig | null>(null)
  const [configError, setConfigError] = useState('')
  useEffect(() => {
    setConfig(null)
    setConfigError('')
    if (!machine) return
    let live = true
    machine.config().then(c => live && setConfig(c), e => live && setConfigError(e instanceof Error ? e.message : String(e)))
    return () => { live = false }
  }, [machine])
  const favorites = useMemo(() => state.settings.favoriteModels[machineId] ?? [], [state.settings.favoriteModels, machineId])
  const [starring, setStarring] = useState(false)
  const isStarred = (m: { instanceId: string; slug: string }) => favorites.some(f => sameModel(f, { instanceId: m.instanceId, model: m.slug }))
  // Starred models come first in the picker, in the order they were starred.
  const modelOptions = useMemo(() => {
    const models = config?.models ?? []
    const starred = favorites.map(f => models.find(m => sameModel(f, { instanceId: m.instanceId, model: m.slug }))).filter(m => m !== undefined)
    const rest = models.filter(m => !starred.includes(m))
    return [
      { value: '', label: config?.defaultModel ? `Default (${config.defaultModel.model})` : 'Server default' },
      ...starred.map(m => ({ value: `${m.instanceId}\u0000${m.slug}`, label: `★ ${m.name} · ${m.provider}` })),
      ...rest.map(m => ({ value: `${m.instanceId}\u0000${m.slug}`, label: `${m.name} · ${m.provider}` })),
    ]
  }, [config, favorites])
  // Stars for models the server no longer offers stay listed, so they can be taken away.
  const gone = favorites.filter(f => !(config?.models ?? []).some(m => sameModel(f, { instanceId: m.instanceId, model: m.slug })))
  if (!machine) return null
  const projects = machine.projects()
  const projectOptions = [{ value: SCRATCH, label: 'No project' }, ...projects.map(p => ({ value: p.id, label: p.title }))]
  const readOnly = state.machines.some(m => m.id === machineId && !m.canOperate)
  return (
    <>
      <div className="px-4 pt-3 text-[13px] text-text-dim">New threads from the glasses</div>
      <Row label="Project">
        <Select title="Project" value={projectOn(s.projectId, projects)} options={projectOptions} onValueChange={projectId => void fleet.updateNewThread(machineId, { projectId })} />
      </Row>
      <Row label="Model" hint={configError ? `Couldn't load models: ${configError}` : undefined}>
        <Select title="Model"
          value={s.model ? `${s.instanceId}\u0000${s.model}` : ''}
          options={modelOptions}
          disabled={!config}
          onValueChange={value => {
            const [instanceId = '', model = ''] = value.split('\u0000')
            void fleet.updateNewThread(machineId, { instanceId, model })
          }}
        />
      </Row>
      {config && (config.models.length > 0 || favorites.length > 0) && (
        <>
          <button type="button" aria-expanded={starring} onClick={() => setStarring(v => !v)} className="flex w-full cursor-pointer items-center gap-4 bg-surface p-4 text-left">
            <div className="min-w-0 flex-1">
              <span className="block text-[15px] tracking-[-0.15px]">Starred models</span>
              <p className="mt-1 mb-0 text-[13px] text-text-dim">{favorites.length ? `${favorites.length} starred. Swipe through them on the glasses when you start a thread.` : 'Star models to pick from them on the glasses.'}</p>
            </div>
            <IcGuideChevronSmallDrillDown width={24} height={24} className={`shrink-0 ${starring ? 'rotate-180' : ''}`} />
          </button>
          {starring && config.models.map(m => (
            <ToggleRow key={`${m.instanceId}\u0000${m.slug}`} label={`${m.name} · ${m.provider}`} checked={isStarred(m)}
              onChange={() => void fleet.toggleFavoriteModel(machineId, { instanceId: m.instanceId, model: m.slug, name: `${m.name} · ${m.provider}` })} />
          ))}
          {starring && gone.map(f => (
            <ToggleRow key={`${f.instanceId}\u0000${f.model}`} label={f.name} hint="Not offered by this machine now" checked
              onChange={() => void fleet.toggleFavoriteModel(machineId, f)} />
          ))}
        </>
      )}
      <Row label="Permissions">
        <Select title="Permissions" value={s.runtimeMode} options={RUNTIME_MODES} onValueChange={runtimeMode => void fleet.updateNewThread(machineId, { runtimeMode: runtimeMode as RuntimeMode })} />
      </Row>
      {readOnly && <div className="px-4 py-3 text-[13px] text-negative">This machine is paired read-only, so the glasses can watch but not send. Pair it again with operate access.</div>}
    </>
  )
}

/** Machines linked in T3 to a paired one: each can be added with a pairing code T3 makes for it. */
function LinkedMachines({ fleet, linked }: { fleet: Fleet; linked: LinkedMachine[] }) {
  if (!linked.length) return null
  const addable = linked.filter(l => !l.problem)
  const busy = linked.some(l => l.adding)
  return (
    <Section
      label={linked.length === 1 ? '1 linked machine found' : `${linked.length} linked machines found`}
      action={addable.length > 1 ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => void fleet.addAllLinked()}>Add all</Button> : undefined}
      note="Linked to a paired machine in T3. Adding one pairs it with this phone at its own addresses, Tailscale first and T3 Connect as the fallback, with the same access as the machine it is linked to."
    >
      {linked.map(l => (
        <div key={l.id} className="flex items-center gap-4 bg-surface p-4">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] tracking-[-0.15px]">{l.label}</span>
            <span className="mt-1 block text-[13px] text-text-dim">{['Linked to ' + l.viaLabel, l.details].filter(Boolean).join(' · ')}</span>
            {(l.problem ?? l.error) && <span className="mt-1 block text-[13px] text-negative">{l.problem ?? l.error}</span>}
            {!l.problem && !l.error && l.warning && <span className="mt-1 block text-[13px] text-text-dim">{l.warning}</span>}
          </span>
          {!l.problem && (
            <Button size="sm" disabled={l.adding} aria-label={`Add ${l.label}`} onClick={() => void fleet.addLinked(l.id)}>
              {l.adding ? 'Adding…' : l.error ? 'Try again' : 'Add'}
            </Button>
          )}
        </div>
      ))}
    </Section>
  )
}

/** Paired machines, ones found nearby, and adding more. */
export function MachinesTab({ fleet, state }: { fleet: Fleet; state: FleetState }) {
  const [found, setFound] = useState<FoundMachine[]>([])
  useEffect(() => {
    if (!CANDIDATE_ORIGINS.length) return
    let live = true
    const scan = () => fleet.discover(CANDIDATE_ORIGINS).then(f => live && setFound(f))
    void scan()
    const timer = setInterval(scan, 20_000)
    return () => { live = false; clearInterval(timer) }
  }, [fleet, state.machines.length])

  const [offers, setOffers] = useState<ConnectOffer[]>([])
  const [offerOpen, setOfferOpen] = useState('')
  const routes = state.machines.map(m => [m.id, m.link, m.host, m.automatic].join()).join(';')
  useEffect(() => {
    let live = true
    void fleet.connectOffers().then(o => live && setOffers(o))
    return () => { live = false }
  }, [fleet, routes])

  const [diag, setDiag] = useState<Record<string, DiagStep[] | 'running'>>({})
  const test = (id: string) => {
    setDiag(d => ({ ...d, [id]: 'running' }))
    void fleet.diagnose(id).then(steps => setDiag(d => ({ ...d, [id]: steps })))
  }
  const [addOpen, setAddOpen] = useState(false)
  const [expanded, setExpanded] = useState('')
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null)
  const closeSheet = useCallback(() => setRemoving(null), [])

  return (
    <>
      {state.machines.length > 1 && (
        <Section label="New threads" note="Where a thread you start from the glasses goes. You can also switch machine there, before you speak. Each machine’s project, model and permissions are in its card below.">
          <Row label="Start on">
            <Select title="Start on" value={fleet.defaultMachine?.id ?? ''} options={state.machines.map(m => ({ value: m.id, label: m.label }))} onValueChange={id => void fleet.setDefaultMachine(id)} />
          </Row>
        </Section>
      )}
      <Section
        label={state.machines.length + state.offMachines.length > 0 ? 'Paired with this phone' : 'Connect a machine'}
        note={state.machines.length + state.offMachines.length > 0
          ? 'With both addresses paired, Tailscale is used first and T3 Connect when it is out of reach.'
          : 'Use the machine’s Tailscale address (ends in .ts.net) for private access, or its T3 Connect address (ends in .t3coderelay.com).'}
      >
        {[...state.machines, ...state.offMachines].map(m => (
          <div key={m.id} className="bg-surface">
            <button type="button" aria-expanded={expanded === m.id} onClick={() => setExpanded(id => (id === m.id ? '' : m.id))} className="flex w-full cursor-pointer items-center gap-4 p-4 text-left">
              <StatusDot connected={!m.off && m.link === 'live'} />
              <span className={`min-w-0 flex-1 ${m.off ? 'opacity-50' : ''}`}>
                <span className="block truncate text-[15px] tracking-[-0.15px]">{m.label}</span>
                <span className="mt-1 block truncate text-[13px] text-text-dim">
                  {m.off
                    ? 'Off: threads hidden'
                    : [m.automatic ? `Auto · ${m.route}` : m.route, m.link === 'live' ? 'Connected' : m.link === 'retrying' ? 'Reconnecting' : 'Connecting', m.canOperate ? '' : 'Read-only'].filter(Boolean).join(' · ')}
                </span>
              </span>
              <IcGuideChevronSmallDrillDown width={24} height={24} className={`shrink-0 ${expanded === m.id ? 'rotate-180' : ''}`} />
            </button>
            {expanded === m.id && (
              <div>
                {m.id !== DEMO_ID && <ToggleRow label="Use this machine" hint={m.host} checked={!m.off} onChange={on => void fleet.setMachineOn(m.id, on)} />}
                {!m.off && <NewThreadDefaults fleet={fleet} state={state} machineId={m.id} />}
                {!m.off && diag[m.id] && <Diagnostics steps={diag[m.id]} />}
                <div className="flex justify-end gap-2 px-4 py-3">
                  <Button size="sm" variant="danger" onClick={() => setRemoving(m)}>Remove</Button>
                  {!m.off && m.id !== DEMO_ID && <Button size="sm" variant="secondary" onClick={() => test(m.id)}>Test connection</Button>}
                </div>
              </div>
            )}
          </div>
        ))}
        {found.map(f => <PairForm key={f.origin} fleet={fleet} origin={f.origin} label={`${f.label} found nearby`} />)}
        {offers.map(o => offerOpen === o.id
          ? <PairForm key={o.id} fleet={fleet} origin={o.origin} label={`T3 Connect for ${o.label}`} initial={o.permissions} />
          : <ListItem key={o.id} title={`Add T3 Connect for ${o.label}`} subtitle="Keeps working when Tailscale is off" onPress={() => setOfferOpen(o.id)} />)}
        {(addOpen || (!state.machines.length && !found.length))
          ? <PairForm fleet={fleet} />
          : <ListItem title="Add a machine or another address" onPress={() => setAddOpen(true)} />}
        {!fleet.demoActive && <ListItem title="Try the demo" subtitle="Sample threads, no server needed" onPress={() => void fleet.startDemo()} />}
      </Section>
      <LinkedMachines fleet={fleet} linked={state.linked} />
      {removing && (
        <ConfirmSheet
          title={removing.id === DEMO_ID ? 'Remove the demo?' : `Remove ${removing.label}?`}
          text={removing.id === DEMO_ID ? undefined : 'This phone forgets it. You’ll need to revoke its sessions separately on the server.'}
          confirm="Remove"
          onConfirm={() => void fleet.remove(removing.id)}
          onClose={closeSheet}
        />
      )}
    </>
  )
}
