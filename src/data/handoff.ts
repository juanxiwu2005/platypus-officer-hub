import type { DemoState, HandoverChecklistItem, HandoverMeeting, Person, Role, RoleHandoff } from "./types"
import { demoEmail } from "./structure"
import { validDate } from "../lib/commands"
import { operationalEmail } from "../lib/operationalEmail"
import { handoffDates, applySchedule } from "../engine/schedule"
import { addNotices } from "./taskWorkflow"
import { handoverLeadId, handoverLearning, mayManageHandover, mayNameSuccessor, meetingDone, successorJoined } from "../lib/handoverSteps"
import { checklistItems, checklistSnapshot, copyChanges, keepTicks, mayAddChecklist, mayTickChecklist, sanitizeHandoverChecklist, updatedCopy } from "../lib/handoverChecklist"
import { can } from "./capabilities"
import { recordCompletedPresidentHandoff } from "./presidentHandoff"
/** Who takes the role over: a new person, someone already in the club (an officer or a former officer), or nobody yet (the role stays open). */
export type Successor=|{kind:"new";name:string;email?:string}|{kind:"existing";personId:string}|{kind:"vacant"}
/**
 * The five-step handover's actions (HANDOFF_FIVE_STEP_CONTRACT.md §4). The six-step flow's actions (season start, interview,
 * handbook draft, confirm and approve, first-week checks, questions, read-back, shadow task, day 7 and day 30 check-ins) were removed
 * on 2026-11-29 (decisions 2 and 3): no screen dispatched them any more. Their saved fields stay in RoleHandoff and load unchanged.
 */
export type HandoffAction =
 |{kind:"startRole";roleId:string}
 |{kind:"retainBuffer";keep:boolean}
 |{kind:"setIncoming";roleId:string;successor:{kind:"new";name:string;email?:string}|{kind:"existing";personId:string}}
 // The lead explicitly records that they sent the invitation themselves.
 |{kind:"invite";roleId:string}
 |{kind:"clearIncoming";roleId:string;expectedIncomingId?:string;expectedNominationVersion?:number}
 |{kind:"prepareInvite";roleId:string;expectedIncomingId:string}
 |{kind:"complete";roleId:string;incomingName?:string;successor?:Successor}
 |{kind:"meetPlan";roleId:string;on:string|null}
 |{kind:"meetDone";roleId:string}
 |{kind:"meetConfirm";roleId:string}
 // The club checklist (HANDOVER_CHECKLIST_CONTRACT.md §3): the lead adds the checklist to a handover named before the template had
 // items for the role; the lead or the next officer ticks or unticks one item, before or after the handover.
 |{kind:"checklistAdd";roleId:string}
 |{kind:"checklistTick";roleId:string;itemId:string;done:boolean}
 // "Update <first name>'s copy too" (DECISIONS §11.18): whoever may change onboarding brings an open handover's own copy up to the
 // club template, ticks kept; with `items` (Undo) the earlier list comes back, its ticks still read from the current copy.
 |{kind:"checklistCopyUpdate";roleId:string;items?:HandoverChecklistItem[]}
export function changeHandoff(s:DemoState,a:HandoffAction):DemoState{
 const record="roleId" in a?s.handoffRoles.find(r=>r.roleId===a.roleId):undefined
 // Juanxi 2026-12-12 (DECISIONS §16): starting, naming, Undo and the invitation belong to whoever may manage the role's handover
 // (mayManageHandover); leaving a role open, the one-on-one (step 4), confirming the handover (step 5) and the club checklist stay
 // with the president (handoverLeadId), for every role.
 const leads=(roleId:string)=>!!s.viewerId&&handoverLeadId(s,roleId)===s.viewerId
 const manages=(roleId:string)=>mayManageHandover(s,roleId)
 const update=(patch:object)=>({...s,handoffRoles:s.handoffRoles.map(r=>r===record?{...r,...patch}:r)})
 if(a.kind==="startRole")return manages(a.roleId)?openRole(s,a.roleId)??s:s
 // Naming, and leaving a role open with nobody named (the lead's separate decision, with no step gates), work for any role, with or
 // without a season: the role's record (and a one-role season) is opened in the same action. A refused action leaves the state
 // exactly as it was, without the record it would have opened.
 const vacant=a.kind==="complete"&&a.successor?.kind==="vacant"&&!record?.incomingId
 if(a.kind==="setIncoming"||vacant){
  // Nobody names themself; only the president manages the President role (mayNameSuccessor).
  if(a.kind==="setIncoming"?!mayNameSuccessor(s,a.roleId,a.successor.kind==="existing"?a.successor.personId:null):!leads(a.roleId))return s
  const opened=record&&!record.completed&&s.handoff?s:openRole(s,a.roleId)
  const rec=opened?.handoffRoles.find(h=>h.roleId===a.roleId)
  if(!opened||!rec)return s
  const next=a.kind==="setIncoming"?nameSuccessor(opened,rec,a.successor):completeHandoff(opened,rec,{kind:"vacant"})
  return next===opened?s:next
 }
 if(a.kind==="retainBuffer")return {...s,people:s.people.map(p=>p.id===s.viewerId?{...p,retainBufferAtHandoff:a.keep}:p)}
 // The club checklist is never a step gate and stays tickable after the handover while the round is the role's record, so a tick
 // needs only the record (the season check below is for the steps). The same state when the item is already in that state.
 if(a.kind==="checklistTick"){
  if(!record||typeof a.done!=="boolean"||!mayTickChecklist(s,record.roleId))return s
  // Without its own copy yet the handover shows the template's items live; the first tick saves that copy.
  const list=checklistItems(s,record.roleId)
  const item=list.find(i=>i.id===a.itemId)
  if(!item||!!item.doneOn===a.done)return s
  const {doneOn:_on,doneBy:_by,...open}=item
  const ticked:HandoverChecklistItem=a.done?{...open,doneOn:s.today,doneBy:s.viewerId}:open
  return update({checklist:list.map(i=>i===item?ticked:i)})
 }
 // Never silent: only this action, pressed in Settings › Onboarding, changes an open handover's copy.
 if(a.kind==="checklistCopyUpdate"){
  if(!record?.incomingId||record.completed||!can(s,"onboarding.edit"))return s
  const copy=record.checklist??[]
  let next:HandoverChecklistItem[]|null=null
  if(a.items===undefined)next=copy.length&&copyChanges(s,record.roleId)?updatedCopy(s,record.roleId):null
  else{const kept=sanitizeHandoverChecklist(a.items);next=kept?keepTicks(kept,copy):null}
  if(!next||JSON.stringify(next)===JSON.stringify(copy))return s
  if(next.length)return update({checklist:next})
  return {...s,handoffRoles:s.handoffRoles.map(r=>r===record?withoutChecklist(r):r)}
 }
 if(!record||!s.handoff)return s
 // A handover named before the template had items for the role: the lead copies the role's items now.
 if(a.kind==="checklistAdd")return mayAddChecklist(s,record.roleId)?update({checklist:checklistSnapshot(s,record.roleId)}):s
 // Only someone who manages the handover can record an invitation for a new next officer before the handover is done.
 if(a.kind==="prepareInvite"){
  const p=s.people.find(x=>x.id===record.incomingId)
  return s.memberSnapshot&&manages(record.roleId)&&!record.completed&&!record.inviteCode&&
   p?.id===a.expectedIncomingId&&p.incomingFor===record.roleId&&!p.setupCompletedOn&&operationalEmail(p.email)?update({}):s
 }
 if(a.kind==="invite"){
  const p=s.people.find(x=>x.id===record.incomingId)
  if(!manages(record.roleId)||record.completed||!p||p.incomingFor!==record.roleId||p.invitationConfirmedOn===s.today)return s
  return {...s,people:s.people.map(x=>x===p?{...x,invitationConfirmedOn:s.today}:x)}
 }
 // The reading, read-back, shadow task, one-on-one and club checklist belonged to the person no longer named; the next one starts
 // clean (naming copies the template again). Questions they raised stay for the outgoing officer.
 if(a.kind==="clearIncoming"){
  if(!manages(record.roleId)||record.completed||!record.incomingId)return s
  // Once a new next officer has joined, Undo is gone (Juanxi 2026-12-12): their account holds the seat.
  if(successorJoined(s,record.roleId))return s
  if(s.memberSnapshot&&(a.expectedIncomingId!==record.incomingId||a.expectedNominationVersion!==record.nominationVersion))return s
  const {meeting:_meeting,checklist:_checklist,inviteCode:_inviteCode,...rest}=record
  const noticeId=`handoff-named:${s.handoff.id}:${record.roleId}:${record.incomingId}`
  return {...s,
   handoffRoles:s.handoffRoles.map(r=>r===record?{...rest,incomingId:null,reading:{},readBack:null,shadowNodeId:null}:r),
   ...(s.memberSnapshot?{notifications:s.notifications.filter(notice=>notice.id!==noticeId)}:{})}
 }
 if(a.kind==="complete")return leads(record.roleId)?completeHandoff(s,record,a.successor??(a.incomingName!==undefined?{kind:"new",name:a.incomingName}:undefined)):s
 // The one-on-one (step 4): the lead may plan its day once someone is named; "We talked" only after steps 1–3; then the next officer confirms.
 if(a.kind==="meetPlan"){
  // Nothing left to plan once both have confirmed the one-on-one.
  if(!leads(record.roleId)||record.completed||!record.incomingId||meetingDone(record.meeting))return s
  const {on:_old,...m}=record.meeting??{}
  if(a.on===null){
   if(record.meeting?.on==null)return s
   // Clearing the only date leaves no empty `meeting: {}` behind.
   if(Object.keys(m).length)return update({meeting:m})
   const {meeting:_drop,...rest}=record
   return {...s,handoffRoles:s.handoffRoles.map(r=>r===record?rest:r)}
  }
  if(typeof a.on!=="string"||!validDate(a.on)||a.on<s.today||record.meeting?.on===a.on)return s
  return update({meeting:{...m,on:a.on}})
 }
 // "We talked" opens with step 4: steps 1–3 done, the same rule as handoverSteps(s, roleId)[3].locked === false.
 if(a.kind==="meetDone")return leads(record.roleId)&&!record.completed&&!record.meeting?.presidentOn&&learned(s,record)?update({meeting:{...record.meeting,presidentOn:s.today}}):s
 if(a.kind==="meetConfirm"){
  if(!record.incomingId||record.incomingId!==s.viewerId||record.completed||!record.meeting?.presidentOn||record.meeting.incomingOn)return s
  return update({meeting:{...record.meeting,incomingOn:s.today}})
 }
 return s
}

/** Finished rounds (and any record a new season replaces) go to handoffHistory, so a second handoff of a role never erases the first one. */
function keepHistory(s:DemoState,records:RoleHandoff[]):DemoState{
 const done=records.filter(r=>r.completed||r.interview.length||r.entries.length)
 return done.length?{...s,handoffHistory:[...(s.handoffHistory??[]),...done.map(r=>({...r,season:s.handoff?.id??null}))]}:s
}
/**
 * Open a role's handover record (startRole, and naming or leaving open without an open record): with no season, a one-role season
 * is created; a finished round goes to handoffHistory and a new one starts. Null when the role does not exist or its record is
 * already open. No permission check: callers check the lead.
 */
function openRole(s:DemoState,roleId:string):DemoState|null{
 const role=s.roles.find(r=>r.id===roleId)
 if(!role)return null
 const old=s.handoffRoles.find(h=>h.roleId===role.id)
 // What earlier new officers said was missing (accepted by the president) stays with the role for the next round.
 const fresh={...seasonRecord(role),...(old?.reviews?.some(x=>x.accepted)?{reviews:old.reviews.filter(x=>x.accepted)}:{})}
 const reviewed=recordCompletedPresidentHandoff(s)
 const finished=reviewed.presidentHandoffReviews?.some(entry=>entry.roundId===s.handoff?.id)
 if(!s.handoff||finished){
  const archived=keepHistory(reviewed,s.handoffRoles)
  const used=new Set([...(archived.handoffHistory??[]).map(h=>h.season),...(archived.presidentHandoffReviews??[]).map(entry=>entry.roundId)])
  const base=`season:${s.today}`
  let id=base
  for(let i=2;used.has(id);i++)id=`${base}:${i}`
  return {...archived,handoff:{id,from:s.today,to:handoffDates(s.today).review,roleIds:[role.id],partial:true},handoffRoles:[fresh]}
 }
 if(old&&!old.completed)return null
 // A role left open at its last handoff is reopened with the interview and handbook it already has; a role handed to someone starts a new round.
 // A new round never starts with a checklist: naming copies the template (the finished round keeps its list in handoffHistory).
 const next=old&&!role.holderId&&old.incomingId===null?{...withoutChecklist(old),completed:false,reviewed:false,checks:[],outgoingId:old.outgoingId}:fresh
 // The finished round is kept in handoffHistory, never overwritten (D-6a: keep history), including a round that left the role
 // open: the reopened record reuses its interview and handbook, but its finish would otherwise overwrite the left-open one.
 return {...(old?keepHistory(s,[old]):s),handoff:{...s.handoff,roleIds:s.handoff.roleIds.includes(role.id)?s.handoff.roleIds:[...s.handoff.roleIds,role.id]},handoffRoles:old?s.handoffRoles.map(h=>h===old?next:h):[...s.handoffRoles,next]}
}
/** The record without its club checklist (absent, never an empty list, means "no checklist"). */
function withoutChecklist(r:RoleHandoff):RoleHandoff{
 if(!("checklist" in r))return r
 const {checklist:_drop,...rest}=r
 return rest
}
/**
 * Steps 1–3 of the five-step handover: a next officer named who has read every document on the club's current reading list
 * (handoverLearning counts against it, as handoverBlockers does) and knows all required cards.
 */
function learned(s:DemoState,r:RoleHandoff):boolean{
 const l=handoverLearning(s,r.incomingId)
 return !!r.incomingId&&l.read>=l.readings&&l.cards>=l.required
}
/** A season record for one role: the role's current holder is the outgoing officer; nothing is filled in yet. */
export const seasonRecord=(r:Role):RoleHandoff=>({roleId:r.id,outgoingId:r.holderId,interview:[],entries:[],sources:[],fingerprint:"",source:"",model:null,confirmed:false,approved:false,checks:[],completed:false,reviewed:false,incomingId:null})
/** While a season is open, a role added later (Settings) joins it, so its card and handbook work like the others. No season: unchanged. */
export function syncSeasonRoles(s:DemoState):DemoState{
 if(!s.handoff||s.handoff.partial)return s
 const holderOf=(id:string)=>s.roles.find(r=>r.id===id)?.holderId??null
 // A role open when the season began and filled since (Settings) now has an outgoing officer.
 const refreshed=s.handoffRoles.map(h=>!h.completed&&h.outgoingId===null&&holderOf(h.roleId)?{...h,outgoingId:holderOf(h.roleId)}:h)
 const missing=s.roles.filter(r=>!refreshed.some(h=>h.roleId===r.id))
 const changed=missing.length>0||refreshed.some((h,i)=>h!==s.handoffRoles[i])
 if(!changed)return s
 return {...s,handoff:{...s.handoff,roleIds:[...s.handoff.roleIds,...missing.map(r=>r.id).filter(id=>!s.handoff!.roleIds.includes(id))]},handoffRoles:[...refreshed,...missing.map(seasonRecord)]}
}
/**
 * Saves from before the Handoff redesign (v14–v21): a finished handoff there left the outgoing officer looking like a current officer
 * without a role and gave the new one an empty email, so Settings could never be saved again (B1). Mark such people as former officers
 * and give a new officer with no email a fictional example.org one. Nothing else changes; returns the same object when nothing is wrong.
 */
export function repairLegacyHandoff(s:DemoState):DemoState{
 const holds=new Set(s.roles.map(r=>r.holderId).filter(Boolean))
 const outgoing=new Set((s.handoffRoles??[]).filter(h=>h.completed).map(h=>h.outgoingId).filter(Boolean))
 let changed=false
 const people=s.people.map(p=>{
  let q=p
  if(!p.leftOn&&!p.incomingFor&&!holds.has(p.id)&&outgoing.has(p.id)){q={...q,leftOn:s.handoffRoles.find(h=>h.completed&&h.outgoingId===p.id)?.completedOn??s.today};changed=true}
  if(!p.email.trim()&&p.id.startsWith("incoming:")){q={...q,email:uniqueDemoEmail(s,p.name)};changed=true}
  return q
 })
 return changed?{...s,people}:s
}
/**
 * Why an email typed for a new next officer cannot be used (the role page shows the same words), or null when it can: it must look
 * like an address (one @, a dot after it, no spaces, at most 254 characters) and belong to nobody else in the club.
 */
export function invitationEmailProblem(s:DemoState,raw:string):string|null{
 const email=raw.trim().toLowerCase()
 if(!email)return null
 if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return "Enter an email address, for example name@example.org."
 if(s.people.some(p=>p.email.trim().toLowerCase()===email||operationalEmail(p.accountEmail)===email))return "Someone in the club already uses this email."
 return null
}
/** Undo keeps the person's history. Renaming the same nominee can start a new invitation. */
export function reusableHandoverCandidate(s: DemoState, roleId: string, name: string, email: string): Person | undefined {
 const address=operationalEmail(email)
 return address?s.people.find(person=>person.incomingFor===roleId&&!person.leftOn&&person.email.trim().toLowerCase()===address&&
  person.name.toLowerCase()===name.trim().toLowerCase()&&!takingOver(s,person.id)):undefined
}

/** A fictional example.org address for a new officer, distinct from everyone's (Settings requires one). */
function uniqueDemoEmail(s:DemoState,name:string):string{
 const taken=new Set(s.people.map(p=>p.email.toLowerCase()))
 const base=demoEmail(name),[local]=base.split("@")
 for(let n=1;;n++){const email=n===1?base:`${local}.${n}@example.org`;if(!taken.has(email.toLowerCase()))return email}
}

const blankPerson=(roleId:string):Omit<Person,"id"|"name"|"email">=>({roleId,channels:["email"],remindAt:"morning",busyWeeks:[],careerGoal:"",interests:"",personalBufferDays:1,personalBufferEnabled:true,phone:"",expectations:"",freeSlots:[],setupCompletedOn:null})
/**
 * Finish a role handover (the lead only; checked by the caller). Either the named next officer takes over, allowed only when
 * handoverBlockers (src/lib/handoverSteps.ts) is empty: the next officer named, every reading on the club's list read and 75 required cards known, the
 * one-on-one confirmed by both, and for the President role every other role in the round handed over. The reducer checks those
 * conditions directly, without the blockers' wording, which only the lazily loaded role page needs (entry budget, contract §7);
 * src/test/handoverReducer.test.ts holds the two together. Or the role is left open (successor vacant,
 * nobody named), which has no step gates. The handbook approval and its freshness no longer matter (contract §4).
 * Moves: the role's holder; the outgoing officer's open tasks (to the next officer at once: Not claimed becomes To do, every other
 * status stays; with nobody named they have no owner and are Not claimed); the outgoing officer becomes a former officer.
 * A club member who takes a role leaves their old one open. The president role always keeps a holder.
 */
function completeHandoff(s:DemoState,record:RoleHandoff,given:Successor|undefined):DemoState{
 const role=s.roles.find(r=>r.id===record.roleId)
 if(!s.handoff||!role||record.completed)return s
 if(role.holderId&&role.holderId!==record.outgoingId)return s
 // A successor already named (setIncoming) is the one who takes over; naming another one now would be a second, conflicting decision.
 if(record.incomingId&&given)return s
 // Without a named next officer only "leave open" remains: a new person or club member is named with setIncoming first.
 const succ:Successor|undefined=record.incomingId?{kind:"existing",personId:record.incomingId}:given?.kind==="vacant"?given:undefined
 if(!succ||(succ.kind!=="vacant"&&!(learned(s,record)&&meetingDone(record.meeting))))return s
 const holder=s.people.find(p=>p.id===role.holderId)
 if(role.holderId&&!holder)return s
 let incoming:Person|null=null,vacated:Role|undefined
 if(succ.kind==="vacant"){
  if(role.fn==="president"||!holder)return s
 }else{
  const p=s.people.find(x=>x.id===succ.personId)
  if(!p||p.id===role.holderId||p.id===record.outgoingId)return s
  vacated=s.roles.find(r=>r.holderId===p.id&&r.id!==role.id)
  if(vacated?.fn==="president")return s
  if(s.memberSnapshot&&p.incomingFor&&!p.setupCompletedOn)return s
  const {leftOn:_formerMark,incomingFor:_waiting,...profile}=p
  incoming={...profile,roleId:role.id}
 }
 // The outgoing officer's open tasks. If they already moved to another role, only the tasks of this role's function go.
 const from=holder?.id??record.outgoingId
 const moved=new Set(s.nodes.filter(n=>!!from&&n.ownerId===from&&n.status!=="done"&&(!!holder||n.fn===role.fn)).map(n=>n.id))
 const owner=incoming?.id??null
 const president=s.roles.find(r=>r.fn==="president")?.holderId??s.viewerId
 const {inviteCode:_inviteCode,...finishedRecord}=record
 let next:DemoState=applySchedule({...s,
  handoffRoles:s.handoffRoles.map(h=>h===record?{...finishedRecord,completed:true,incomingId:owner,completedOn:s.today}:h),
  viewerId:holder&&s.viewerId===holder.id?(owner??president):s.viewerId,
  roles:s.roles.map(r=>r.id===role.id?{...r,holderId:owner}:r.id===vacated?.id?{...r,holderId:null}:r),
  people:[...s.people.map(p=>p.id===incoming?.id?incoming:p.id===holder?.id?{...p,leftOn:s.today,...(p.retainBufferAtHandoff?{}:{personalBufferDays:1,bufferHistoryFrom:s.today})}:p),...(incoming&&!s.people.some(p=>p.id===incoming!.id)?[incoming]:[])],
  // No one-by-one "I've got it" (decision 8, superseding D-2a): a Not claimed task becomes To do for the next officer; others keep their status.
  nodes:s.nodes.map(n=>!moved.has(n.id)?n:owner?{...n,ownerId:owner,ownerVersion:(n.ownerVersion??0)+1,assignedOn:s.today,...(n.status==="unclaimed"?{status:"accepted" as const,acceptedOn:s.today}:{})}:{...n,ownerId:null,ownerVersion:(n.ownerVersion??0)+1,status:"unclaimed" as const,acceptedOn:null,assignedOn:s.today}),
  extensionRequests:s.extensionRequests.map(r=>r.status==="pending"&&moved.has(r.nodeId)?{...r,status:"cancelled" as const}:r),
  silenceCases:s.silenceCases.map(c=>!c.closedOn&&moved.has(c.nodeId)?{...c,closedOn:s.today}:c)})
 const first=[...moved][0]
 if(incoming&&first)next=addNotices(next,first,[incoming.id],"info",`${moved.size} open task${moved.size===1?"":"s"} from ${role.displayName} ${moved.size===1?"is":"are"} now yours.`,`handoff:${s.handoff.id}:${role.id}:${incoming.id}`)
 return recordCompletedPresidentHandoff(next)
}

/**
 * Name the next holder before the handover is finished (the lead only; checked by the caller). A new person is created now, marked
 * `incomingFor` (not an officer yet); someone already in the club just gets an incoming term. Either way they work through their
 * own steps but cannot change tasks until the handover. Change the choice with clearIncoming first. The next officer gets one
 * notice; a Notice carries only a task id, so this one has none ("") and its text says what to do. The role's items in the club's
 * Settings → Onboarding template are copied into the record in the same action (HANDOVER_CHECKLIST_CONTRACT.md decision 2b: a
 * copy, so later template edits never change this handover); with no items the record has no checklist.
 */
function nameSuccessor(s:DemoState,record:RoleHandoff,succ:{kind:"new";name:string;email?:string}|{kind:"existing";personId:string}):DemoState{
 const role=s.roles.find(r=>r.id===record.roleId)
 if(!s.handoff||!role||record.completed||record.incomingId)return s
 const season=s.handoff.id
 const list=checklistSnapshot(s,role.id)
 const named=(h:RoleHandoff,personId:string):RoleHandoff=>{
  const revision=s.memberSnapshot?{nominationVersion:(h.nominationVersion??0)+1}:{}
  return list.length?{...h,...revision,incomingId:personId,checklist:list}:{...withoutChecklist(h),...revision,incomingId:personId}
 }
 const set=(personId:string,people=s.people)=>addNotices({...s,people,handoffRoles:s.handoffRoles.map(h=>h===record?named(h,personId):h)},"",[personId],"info",`You are taking over ${role.displayName}. Your handover has five steps.`,`handoff-named:${season}:${role.id}`)
 if(succ.kind==="existing"){
  const p=s.people.find(x=>x.id===succ.personId)
  if(!p||p.incomingFor||p.id===role.holderId||p.id===record.outgoingId||s.roles.some(r=>r.holderId===p.id&&r.fn==="president")||takingOver(s,p.id,role.id))return s
  return set(p.id)
 }
 if(s.memberSnapshot){
  const email=operationalEmail(succ.email)
  if(!email)return s
  const previouslyNamed=reusableHandoverCandidate(s,role.id,succ.name,email)
  if(previouslyNamed)return set(previouslyNamed.id,s.people.map(person=>person===previouslyNamed?{...person,setupCompletedOn:null}:person))
 }
 const person=newPerson(s,role,succ.name,succ.email)
 if(!person)return s
 person.incomingFor=role.id
 return set(person.id,[...s.people,person])
}

/**
 * Whether this person is already the named next officer of another role whose handover is open and unfinished. Nobody takes two
 * roles over at once: after the first handover they would lead and take over the same role, with steps nobody can finish. The
 * name step's list (src/pages/handover/RolePage.tsx) leaves them out by the same rule.
 */
export function takingOver(s:DemoState,personId:string,exceptRoleId?:string):boolean{
 return s.handoffRoles.some(h=>h.roleId!==exceptRoleId&&!h.completed&&h.incomingId===personId)
}

/**
 * Loading and import (contract §3): a saved one-on-one that is not an object becomes absent, and so does any of its dates that is
 * not a real `YYYY-MM-DD` day (null, the type's "cleared", is kept). Everything else in old saves stays as it was; returns the same
 * object when nothing is wrong. Malformed records are left for the other readers, which already skip them.
 */
export function withSanitizedMeetings(s:DemoState):DemoState{
 if(!Array.isArray(s.handoffRoles))return s
 let changed=false
 const handoffRoles=s.handoffRoles.map(h=>{
  if(!h||typeof h!=="object"||!("meeting" in h))return h
  const m:unknown=h.meeting
  if(m===undefined)return h
  const {meeting:_drop,...rest}=h
  if(!m||typeof m!=="object"||Array.isArray(m)){changed=true;return rest}
  const raw=m as Record<string,unknown>,kept:HandoverMeeting={}
  for(const key of ["on","presidentOn","incomingOn"] as const){
   const v=raw[key]
   if(v===null||(typeof v==="string"&&validDate(v)))kept[key]=v
  }
  if(Object.keys(raw).length===Object.keys(kept).length)return h
  changed=true
  return Object.keys(kept).length?{...rest,meeting:kept}:rest
 })
 return changed?{...s,handoffRoles}:s
}

/**
 * Loading, reset and import (HANDOVER_CHECKLIST_CONTRACT.md §3): every saved club checklist, in the open records and in
 * handoffHistory, goes through sanitizeHandoverChecklist; a checklist with nothing valid left becomes absent. Returns the same
 * object when nothing is wrong, like withSanitizedMeetings. Malformed records are left for the other readers, which skip them.
 */
export function withSanitizedChecklists(s:DemoState):DemoState{
 const clean=<T extends RoleHandoff>(list:T[]|undefined):T[]|undefined=>{
  if(!Array.isArray(list))return list
  let changed=false
  const out=list.map(h=>{
   if(!h||typeof h!=="object"||!("checklist" in h)||h.checklist===undefined)return h
   const kept=sanitizeHandoverChecklist(h.checklist)
   if(kept===h.checklist)return h
   changed=true
   const {checklist:_drop,...rest}=h
   return (kept?{...rest,checklist:kept}:rest) as T
  })
  return changed?out:list
 }
 const handoffRoles=clean(s.handoffRoles),handoffHistory=clean(s.handoffHistory)
 if(handoffRoles===s.handoffRoles&&handoffHistory===s.handoffHistory)return s
 return {...s,handoffRoles:handoffRoles as RoleHandoff[],...(handoffHistory?{handoffHistory}:{})}
}

/** A new fictional person for a role, with a free id, name and example.org email; null when the name is empty, too long or already in the club. */
function newPerson(s:DemoState,role:Role,rawName:string,rawEmail?:string):Person|null{
 const name=rawName.trim()
 if(!name||name.length>80||s.people.some(p=>p.name.toLowerCase()===name.toLowerCase()))return null
 // An email given for the invitation must look like one and belong to nobody else in the club; none given: a fictional one.
 const email=typeof rawEmail==="string"?rawEmail.trim().toLowerCase():""
 if(email&&invitationEmailProblem(s,email))return null
 // Never reuse the id of someone named and then dropped: old notices and history would point at the new person.
 const used=new Set([...s.people.map(p=>p.id),...s.notifications.map(n=>n.recipientId),...(s.roleTerms??[]).map(t=>t.personId),...s.handoffRoles.flatMap(h=>[h.incomingId,h.outgoingId]),...(s.handoffHistory??[]).flatMap(h=>[h.incomingId,h.outgoingId])])
 let id=`incoming:${s.handoff!.id}:${role.id}`
 for(let n=2;used.has(id);n++)id=`incoming:${s.handoff!.id}:${role.id}:${n}`
 return {...blankPerson(role.id),id,name,email:email||uniqueDemoEmail(s,name),bufferHistoryFrom:s.today}
}
