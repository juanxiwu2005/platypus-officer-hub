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

describe("personal buffer ethics and cold start",()=>{
 it("uses only dated local completed tasks, gradually adjusts, and resets at handoff",()=>{
  const s=seedDemo(),person=s.people.find(p=>p.id==='maya')!
  expect(personalBuffer(s,person).days).toBe(1)
  const completed=s.nodes.slice(0,6).map(n=>({...n,ownerId:person.id,status:'done' as const,completedOn:'2026-10-21'}))
  const learned={...s,nodes:completed,contributions:completed.map(n=>({personId:person.id,nodeId:n.id,points:1,onTime:false,completedOn:'2026-10-21'}))}
  expect(personalBuffer(learned,person).days).toBe(2)
  expect(personalBuffer(learned,{...person,bufferHistoryFrom:s.today}).days).toBe(1)
  expect(personalBuffer(learned,{...person,personalBufferEnabled:false}).days).toBe(1)
  expect(learned.contributions.every(c=>c.points===1)).toBe(true)
 })
})

describe("a member's days-early choice (Juanxi 2026-12-12)",()=>{
 it("never changes the club's plan or forecast, and reads only the member's own choice",()=>{
  const s=seedDemo(),early={...s,people:s.people.map(p=>({...p,daysEarly:5}))}
  expect(computeSchedule(early)).toEqual(computeSchedule(s))
  expect(computeForecast(early)).toEqual(computeForecast(s))
  const person=s.people.find(p=>p.id==='maya')!
  expect([0,1,2,3,5].map(d=>earlyDays({...person,daysEarly:d}))).toEqual([0,1,2,3,5])
  expect([earlyDays(undefined),earlyDays(person),earlyDays({...person,daysEarly:9})]).toEqual([0,0,0])
 })
})
