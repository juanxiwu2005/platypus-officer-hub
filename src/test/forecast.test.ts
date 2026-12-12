import { describe,it,expect } from "vitest"
import { seedDemo } from "../data/seed"
import { computeForecast,forecastColor,forecastQueue } from "../engine/forecast"
import { applySchedule,computeSchedule,personalBuffer } from "../engine/schedule"
import { earlyDays } from "../lib/ownDates"
describe("WP5 forecast",()=>{
 it("is pure and deterministic across node order, with 1,000 samples per node",()=>{const s=seedDemo(),before=JSON.stringify(s),a=computeForecast(s);expect(computeForecast(s)).toEqual(a);expect(computeForecast({...s,nodes:[...s.nodes].reverse()})).toEqual(a);expect(JSON.stringify(s)).toBe(before);expect(Object.values(a.nodes).every(r=>r.runs===1000&&r.probability>=0&&r.probability<=1&&r.reasons.length<=2)).toBe(true)})
 it("uses exact traffic-light boundaries",()=>{expect([.499,.5,.799,.8].map(forecastColor)).toEqual(["red","yellow","yellow","green"])})
 it("propagates blocked and unfinished dependencies and recomputes when time advances",()=>{const s=seedDemo(undefined,"v2");const f=computeForecast(s);expect(f.nodes['t-news'].probability).toBe(0);expect(forecastQueue(s,f).map(n=>n.id)).toContain('t-news');const child=s.nodes.find(n=>n.id==='e-night:purchaseRequest')!;const missing=applySchedule({...s,nodes:s.nodes.map(n=>n.id===child.id?{...n,dependsOn:['missing']}:n)});expect(computeForecast(missing).nodes[child.id].probability).toBe(0);const later={...s,today:'2027-03-20'};expect(computeForecast(later).nodes['e-night:purchaseRequest'].probability).toBe(0)})
 it("disabled personal buffer equals standard scheduling and never changes contribution scores",()=>{const s=seedDemo();const disabled={...s,people:s.people.map(p=>({...p,personalBufferDays:10,personalBufferEnabled:false}))};const standard={...s,people:s.people.map(p=>({...p,personalBufferDays:1}))};expect(computeForecast(disabled)).toEqual(computeForecast(standard));expect(disabled.contributions).toEqual(s.contributions)})
 it("handles dependency cycles conservatively",()=>{const s=seedDemo();s.nodes[0]={...s.nodes[0],status:'accepted',dependsOn:[s.nodes[0].id]};expect(computeForecast(s).nodes[s.nodes[0].id].probability).toBe(0)})
 it("finishes a representative 1,000-run forecast within one second",()=>{const start=performance.now();computeForecast(seedDemo());expect(performance.now()-start).toBeLessThan(1000)})
})

describe("the old personal buffer is stored but inert (Juanxi 2026-12-12)",()=>{
 it("reads only the owner's extra days: no history, no on/off switch, no stored buffer",()=>{
  const s=seedDemo(),person=s.people.find(p=>p.id==='maya')!
  expect(personalBuffer(s,person).days).toBe(0)
  const completed=s.nodes.slice(0,6).map(n=>({...n,ownerId:person.id,status:'done' as const,completedOn:'2026-10-21'}))
  const learned={...s,nodes:completed,contributions:completed.map(n=>({personId:person.id,nodeId:n.id,points:1,onTime:false,completedOn:'2026-10-21'}))}
  expect(personalBuffer(learned,person).days).toBe(0)
  const stored={...person,personalBufferDays:4,personalBufferEnabled:true}
  expect(personalBuffer(learned,stored).days).toBe(0)
  expect(personalBuffer(learned,{...person,daysEarly:2}).days).toBe(2)
  expect(learned.contributions.every(c=>c.points===1)).toBe(true)
 })
})

describe("a member's extra days (Juanxi 2026-12-12)",()=>{
 it("move only their own latest starts, never a due date or the club's forecast",()=>{
  const s=seedDemo(),early={...s,people:s.people.map(p=>({...p,daysEarly:5}))}
  const a=computeSchedule(s),b=computeSchedule(early)
  for(const id of Object.keys(a.nodes)){expect(b.nodes[id].club).toBe(a.nodes[id].club);expect(b.nodes[id].latestStart<=a.nodes[id].latestStart).toBe(true)}
  expect(computeForecast(early)).toEqual(computeForecast(s))
  const person=s.people.find(p=>p.id==='maya')!
  expect([0,1,2,3,5,10].map(d=>earlyDays({...person,daysEarly:d}))).toEqual([0,1,2,3,5,10])
  expect([earlyDays(undefined),earlyDays(person),earlyDays({...person,daysEarly:11}),earlyDays({...person,daysEarly:1.5})]).toEqual([0,0,0,0])
 })
})
