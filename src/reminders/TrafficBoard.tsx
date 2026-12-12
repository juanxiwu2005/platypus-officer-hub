import { useEffect, useState, type ReactNode, type Ref } from "react"
import type { BandInfo, BoardItem, ScopeGroup } from "./board"
import { groupByScope, isOpenItem } from "./board"
import "./board.css"

const LIGHT = { red: "tb-l-red", amber: "tb-l-amber", green: "tb-l-green" } as const

/**
 * The three lights (Juanxi 2026-12-02, z1 v4). Every band starts collapsed and opens when its header is pressed. Only one
 * band is open at a time, so opening one folds the others; the band that holds the item open in Details is opened for it. A tile only selects: its Details open in the rail.
 * `action` (Send N emails, or Choose how reminders go out) sits in the red band's header row.
 * A crowded light shows one tile per event (plan A, Juanxi 2026-12-11, `groupByScope`); one event opens at a time.
 */
export function TrafficBoard({ bands, seen, selected, onPick, action, summaryRef }: {
  bands: BandInfo[]; seen: ReadonlySet<string>; selected: string | null; onPick: (id: string) => void
  action?: ReactNode; summaryRef?: Ref<HTMLButtonElement>
}) {
  const [open, setOpen] = useState<string | null>(null)
  const [openScope, setOpenScope] = useState<string | null>(null)
  const ownerItem = selected ? bands.flatMap(b => b.items).find(x => x.id === selected) : undefined
  const owner = ownerItem?.band
  useEffect(() => { if (owner) setOpen(owner) }, [owner, selected])
  const ownerScope = ownerItem?.scope ? `${ownerItem.band}:${ownerItem.scope.id}` : null
  useEffect(() => { if (ownerScope) setOpenScope(ownerScope) }, [ownerScope, selected])
  const toggle = (band: string) => setOpen(o => o === band ? null : band)
  return <div className="tb-bands" data-testid="traffic-board">{bands.map(b => {
    const expanded = open === b.band && b.items.length > 0
    const region = `tb-tiles-${b.band}`
    let group = ""
    return <section key={b.band} className={`card tb-band${expanded ? " open" : ""}`} data-testid={`band-${b.band}`} data-band={b.band}>
      <div className="tb-head-row" data-testid={b.band === "red" ? "rq-summary" : undefined}>
        {/* The heading holds the disclosure button (the same pattern as a person's email row). */}
        <h2 className="tb-h">
          <button ref={b.band === "red" ? summaryRef : undefined} type="button" className="tb-head" aria-expanded={expanded} aria-controls={region} disabled={!b.items.length}
            data-testid={`band-toggle-${b.band}`} onClick={() => toggle(b.band)}>
            <span className={`tb-light ${LIGHT[b.band]}${b.count ? "" : " off"}`} aria-hidden="true">{b.count}</span>
            <span className="tb-head-text">
              <span className="tb-title">{b.heading}<span className="sr-only">: {b.count}.</span></span>{" "}
              <span className="tb-sum" data-testid={b.band === "red" ? "rq-summary-line" : `band-summary-${b.band}`}>{b.summary}</span>
            </span>
            <span className="tb-chev" aria-hidden="true" />
          </button>
        </h2>
        {b.band === "red" && action && <span className="tb-action">{action}</span>}
      </div>
      <div id={region} className="tb-tiles" hidden={!expanded}>{expanded && (() => {
        const scopes = groupByScope(b.items, seen)
        const flat = scopes ? b.items.filter(x => !x.scope) : b.items
        return <>
          {flat.map(x => {
            const heading = x.group !== group ? <h3 className="tb-group">{x.group}</h3> : null
            group = x.group
            return <TileWithHeading key={x.id} heading={heading} item={x} done={!isOpenItem(x, seen)} selected={selected === x.id} onPick={onPick} />
          })}
          {scopes && <h3 className="tb-group">By event</h3>}
          {scopes?.map(g => <ScopeTile key={g.id} band={b.band} group={g} open={openScope === `${b.band}:${g.id}`} seen={seen} selected={selected} onPick={onPick}
            onToggle={() => setOpenScope(o => o === `${b.band}:${g.id}` ? null : `${b.band}:${g.id}`)} />)}
        </>
      })()}</div>
    </section>
  })}</div>
}

function TileWithHeading({ heading, item: x, done, selected, onPick }: { heading: ReactNode; item: BoardItem; done: boolean; selected: boolean; onPick: (id: string) => void }) {
  return <>{heading}<button type="button" className={`tb-tile${selected ? " sel" : ""}${done ? " done" : ""}`} data-testid="rq-tile" data-item={x.id} data-kind={x.kind}
    data-node={x.nodeId} data-recipient={x.recipientId} aria-current={selected || undefined} onClick={() => onPick(x.id)}>
    <b>{x.title}</b>
    <small>{x.meta}</small>
    <span className={`tb-tag tb-t-${x.tag.tone}`}>{x.tag.label}</span>
  </button></>
}

function ScopeTile({ band, group: g, open, seen, selected, onPick, onToggle }: {
  band: string; group: ScopeGroup; open: boolean; seen: ReadonlySet<string>; selected: string | null; onPick: (id: string) => void; onToggle: () => void
}) {
  const region = `tb-scope-${band}-${g.id}`
  return <>
    <button type="button" className={`tb-tile tb-scope${open ? " sel" : ""}${g.open ? "" : " done"}`} data-testid="rq-scope" data-scope={g.id}
      aria-expanded={open} aria-controls={region} onClick={onToggle}>
      <b>{g.name}</b>
      <small>{g.counts}</small>
      <span className={`tb-tag ${g.open ? "tb-t-late" : "tb-t-good"}`}>{g.open ? `${g.open} unread` : "All read"}</span>
    </button>
    <div id={region} className="tb-scope-tiles" hidden={!open}>{open && g.items.map(x =>
      <TileWithHeading key={x.id} heading={null} item={x} done={!isOpenItem(x, seen)} selected={selected === x.id} onPick={onPick} />)}</div>
  </>
}
