import { describe,it,expect } from "vitest"
import { seedDemo } from "../data/seed"
import { budgetFor, fundingAdvanceBasis } from "../engine/eventBudget"
import { reducer } from "../data/store"
import { checkPreflight,EMPTY_PACKAGE } from "../lib/preflight"
import { handbookFresh,handbookSources,sourceFingerprint,sanitizeHandbook } from "../lib/handbook"
import { oldSeason,readyToHandOver,withRecord } from "./handoverHelpers"

const request={...EMPTY_PACKAGE,flyer:true,publicPurpose:"Example student learning event",invoiceTo:"ASU",amount:999,mealCost:750,attendees:30,businessMealsForm:true,attendanceList:true}
describe("WP5 preflight and funding",()=>{
 it("checks exactly $25 per person, $999 cap, ASU invoice and Amazon risk",()=>{expect(checkPreflight(request).ready).toBe(true);expect(checkPreflight({...request,amount:1000}).issues).toContainEqual(expect.objectContaining({ruleId:'R11',field:'amount'}));expect(checkPreflight({...request,businessMealsForm:false,attendanceList:false}).issues.map(i=>i.ruleId)).toEqual(['R12','R12']);expect(checkPreflight({...request,mealCost:749,businessMealsForm:false,attendanceList:false}).ready).toBe(true);expect(checkPreflight({...request,amazon:true}).issues[0].severity).toBe('risk');expect(checkPreflight({...request,invoiceTo:'Maya'}).ready).toBe(false)})
 it("does not silently pass unknown or invalid inputs",()=>{expect(checkPreflight({}).ready).toBe(false);expect(checkPreflight({...request,attendees:0}).ready).toBe(false)})
 it("allows finance or leads to advance and spend within the event allocation", () => {
   const initial = seedDemo()
   const eventId = "e-night"
   const event = initial.events.find(e => e.id === eventId)!
   const state = event.budgetItems!.reduce((state, line) =>
     reducer(state, { type: "budgetLineUpdate", eventId, id: line.id, patch: { status: "budget_request" } }), initial)
   const expected = fundingAdvanceBasis(budgetFor(state, state.events.find(e => e.id === eventId)!))!
   const restricted = { ...state, viewerId: "sam" }
   const advance = { type: "advanceFunding", eventId, expected } as const
   expect(reducer(restricted, advance)).toBe(restricted)
   const advanced = reducer(state, advance)
   expect(budgetFor(advanced, advanced.events.find(event => event.id === eventId)!).stage).toBe("budget_approved")
   expect(reducer(advanced, { type: "fundingSpend", eventId, spent: 2001 })).toBe(advanced)
   const spent = reducer(advanced, { type: "fundingSpend", eventId, spent: 500 })
   expect(spent.events.find(event => event.id === eventId)?.fundingAllocation?.spent).toBe(500)
   expect(spent.funding).toBe(state.funding)
 })

})
describe("WP5 sourced handbook and role transition",()=>{
 // The six-step draft, confirm and approve actions were removed on 2026-11-29 (contract decisions 2–3); old saved handbooks keep their sourced snapshot.
 function start(){return oldSeason({...seedDemo(),handoff:null,handoffRoles:[]})}
 function draft(){const s=start(),sources=handbookSources(s,'r-fin');return withRecord(s,'r-fin',{entries:sanitizeHandbook({entries:sources.slice(0,4).map(x=>({sourceId:x.id,text:'HALLUCINATION',date:'2099-01-01'}))},sources),sources,fingerprint:sourceFingerprint(sources),model:'mock',source:'AI mock',confirmed:true,approved:true})}
 it("discards unsupported claims and dates, retaining only exact extracts",()=>{const s=draft(),r=s.handoffRoles.find(r=>r.roleId==='r-fin')!;expect(r.entries.length).toBe(4);expect(JSON.stringify(r.entries)).not.toMatch(/HALLUCINATION|2099/);for(const entry of r.entries)expect(r.sources.find(x=>x.id===entry.sourceId)?.text).toBe(entry.text);expect(sanitizeHandbook({entries:[{sourceId:'invented'}]},r.sources)).toEqual([])})
 it("an old handbook is no longer current once a quoted record changes",()=>{const s=draft(),r=s.handoffRoles.find(r=>r.roleId==='r-fin')!;expect(handbookFresh(r,handbookSources(s,'r-fin'))).toBe(true);const changed={...s,nodes:s.nodes.map(n=>n.ownerId==='maya'?{...n,why:'Updated reason'}:n)};expect(handbookFresh(r,handbookSources(changed,'r-fin'))).toBe(false)})
 it("transfers role contacts and open tasks, resets buffers and preserves sourced snapshots",()=>{let s=draft();s={...s,people:s.people.map(p=>p.id==='maya'?{...p,personalBufferDays:4}:p)};const open=s.nodes.filter(n=>n.ownerId==='maya'&&n.status!=='done');s=reducer(readyToHandOver(s,'r-fin'),{type:'handoffAction',action:{kind:'complete',roleId:'r-fin'}});const id=s.roles.find(r=>r.id==='r-fin')!.holderId!;expect(id).not.toBe('maya');expect(s.contacts[0].ownerRoleId).toBe('r-fin');expect(s.people.find(p=>p.id===id)?.personalBufferDays).toBe(1);expect(s.people.find(p=>p.id==='maya')?.personalBufferDays).toBe(1);/* five steps (contract §4): the tasks are the new officer's at once and keep their status */for(const n of open)expect(s.nodes.find(x=>x.id===n.id)).toMatchObject({ownerId:id,status:n.status==='unclaimed'?'accepted':n.status});expect(s.nodes.some(n=>n.ownerId===id&&n.status==='unclaimed')).toBe(false);expect(s.handoffRoles[1].sources.length).toBeGreaterThan(0)})
 it("only the person opts to keep their own buffer, independently of scores",()=>{let s=start();s=reducer(s,{type:'handoffAction',action:{kind:'retainBuffer',keep:true}});expect(s.people.find(p=>p.id==='alex')?.retainBufferAtHandoff).toBe(true);expect(s.people.find(p=>p.id==='maya')?.retainBufferAtHandoff).toBeUndefined();expect(s.contributions).toEqual(seedDemo().contributions)})
 it("reports stay local and only leaders can mark them reviewed",()=>{let s=seedDemo();s=reducer(s,{type:'reportOutput',outputId:'ask:example',text:'Example answer'});s={...s,viewerId:'maya'};expect(reducer(s,{type:'resolveReport',id:s.feedback[0].id})).toBe(s);expect(reducer({...s,viewerId:'alex'},{type:'resolveReport',id:s.feedback[0].id}).feedback[0].resolved).toBe(true)})
})
