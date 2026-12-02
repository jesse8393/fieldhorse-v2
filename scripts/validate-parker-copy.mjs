// Copy rules for Parker's phase 1 data file (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md,
// Task 10, and the brand rules in its Global Constraints). Reads the file only; nothing touches a database.
// scripts/validate-parker-leads-sql.mjs applies the same file on PGlite and runs the workflows end to end.
//
// The data file keeps every piece of copy in a dollar quoted block whose tag says what it is:
//   $prompt_<agent key>$   an agent's system prompt (plain text)
//   $agent_<agent key>$    the agent's other settings (JSON)
//   $wf_<workflow key>$    a workflow: name, description, category and definition (JSON)
//   $bt_<booking key>$     a booking type (JSON)
//   $settings_parker$      Parker's settings (JSON)
// Everything a customer or the owner reads comes out of those blocks, so a rule checked here holds for all of it.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const FILE = 'supabase/manual/20261201_parker_phase1_data.sql'
const PARKER = '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9'
const OWNER = 'd001cddf-0696-4058-b068-f5da226034f9'
const OWNER_PHONE = '+16294019356'

// Copy fixed word for word by the plan (Task 10 "Copy, exact" and the review notes).
const PRICE_LINE = 'Every project is different, so pricing gets covered on your call with a Parker representative.'
const INSTANT = '{{greeting}}, this is Parker Construction Co. We got your request and are glad you reached out. What kind of project are you planning?'
const MISSED_CALL = 'Hi, this is Parker Construction Co. Sorry we missed your call. What can we help you with? Just reply here.'
const CALL_CONFIRMATION = 'You are all set. A Parker representative will call you {{appointment.start_local}} from this number. Reply here if you need a different time.'
const CALL_REMINDER = 'Reminder from Parker Construction Co.: a Parker representative will call you {{appointment.start_local}}. Reply here if anything changes.'
const NUDGE_2 = '{{greeting}}, Parker Construction Co. again. Is text the easiest way to reach you? Happy to answer any questions right here.'
const NUDGE_3 = '{{greeting}}, just checking in from Parker Construction Co. Still thinking about your project? Reply with a good time and we will set up a quick call.'
const NUDGE_4 = '{{greeting}}, this is our last check in from Parker Construction Co. Whenever you are ready, just reply here.'
// Owner alerts: the notify step's title and body, joined by a line break, then the link, which
// fh_owner_alert adds on its own line (the plan's {{link}}). A notify step's link is not rendered.
const NEW_LEAD_ALERT = 'New lead: {{name}}, {{town}}. {{summary}} From {{lead_channel}}. Reply 1 to take this one. {{link}}'
const BOOKED_CALL_ALERT = 'Call booked: {{name}} {{appointment.start_local}}. {{summary}} {{link}}'
const ESCALATE_WORDS = ['lawyer', 'attorney', 'refund', 'sue', 'suing', 'lawsuit', 'complaint', 'bbb', 'insurance', 'claim', 'adjuster']
const LEAD_TOOLS = ['propose_message', 'add_tag', 'escalate', 'book_call', 'book_visit']
const AGENTS = ['lead_qualifier', 'follow_up', 'client_comms']
const WORKFLOWS = ['speed_to_lead', 'lead_qualifier_ai', 'missed_call_text_back', 'existing_client_request', 'call_reschedule', 'appointment_confirmation']
const LEAD_CHANNELS = ['website', 'meta', 'office_line', 'voicemail']
const ALERT_KINDS = ['new_lead', 'escalation', 'ai_draft', 'missed_call', 'voicemail', 'appointment']

// Placeholders each kind of copy may use: only what the render context gives
// (fh_client_ctx with 20261202090000_workflow_ctx_alert_fields, and the
// reminder sweep's appointment fields).
const PLACEHOLDERS = {
  customer: ['greeting', 'appointment.start_local'],
  owner: ['name', 'phone', 'town', 'summary', 'lead_channel', 'appointment.start_local'],
  prompt: ['greeting'],
  instructions: ['appointment.start_local'],
}

const failures = []
let checks = 0
function check(name, fn) {
  checks++
  try {
    fn()
  } catch (error) {
    failures.push(name)
    console.log(`FAIL ${name}`)
    console.log(`  ${error.message.split('\n').join('\n  ')}`)
  }
}

let sql
try {
  sql = await readFile(new URL(`../${FILE}`, import.meta.url), 'utf8')
} catch (error) {
  if (error.code !== 'ENOENT') throw error
  console.log(`FAIL ${FILE} is missing`)
  process.exit(1)
}

// ---------------------------------------------------------------------------- reading the blocks
const blocks = new Map()
for (const m of sql.matchAll(/\$((?:prompt|agent|wf|bt|settings)_[a-z0-9_]+)\$([\s\S]*?)\$\1\$/g)) {
  assert.ok(!blocks.has(m[1]), `block $${m[1]}$ appears once`)
  blocks.set(m[1], m[2])
}
const json = tag => {
  const text = blocks.get(tag)
  assert.ok(text !== undefined, `block $${tag}$ is in the file`)
  return JSON.parse(text)
}
const prompts = Object.fromEntries(AGENTS.map(key => [key, (blocks.get(`prompt_${key}`) ?? '').trim()]))
const agents = Object.fromEntries(AGENTS.map(key => [key, json(`agent_${key}`)]))
const workflows = Object.fromEntries(WORKFLOWS.map(key => [key, json(`wf_${key}`)]))
const phoneCall = json('bt_phone_call')
const freeEstimate = json('bt_free_estimate')
const settings = json('settings_parker')

/** Every piece of copy, with who reads it. */
const copy = []
const add = (where, audience, text) => { if (typeof text === 'string') copy.push({ where, audience, text }) }
for (const key of AGENTS) {
  add(`prompt ${key}`, 'prompt', prompts[key])
  add(`agent ${key} name`, 'owner', agents[key].name)
  add(`agent ${key} description`, 'owner', agents[key].description)
}
for (const key of WORKFLOWS) {
  const wf = workflows[key]
  add(`workflow ${key} name`, 'owner', wf.name)
  add(`workflow ${key} description`, 'owner', wf.description)
  for (const [id, step] of Object.entries(wf.definition?.steps ?? {})) {
    const at = `workflow ${key} step ${id}`
    if (['send_sms', 'send_email'].includes(step.type)) { add(`${at} body`, 'customer', step.body); add(`${at} subject`, 'customer', step.subject) }
    if (step.type === 'notify') { add(`${at} title`, 'owner', step.title); add(`${at} body`, 'owner', step.body) }
    if (step.type === 'agent') add(`${at} instructions`, 'instructions', step.instructions)
    if (step.type === 'call') add(`${at} whisper`, 'owner', step.whisper)
  }
}
add('booking type phone_call name', 'customer', phoneCall.name)
add('booking type phone_call description', 'customer', phoneCall.description)
add('booking type phone_call confirmation_sms', 'customer', phoneCall.confirmation_sms)
add('booking type phone_call reminder_sms', 'customer', phoneCall.reminder_sms)
const customerTexts = copy.filter(c => c.audience === 'customer' && !/ (name|description)$/.test(c.where))
const steps = key => Object.entries(workflows[key].definition.steps)
const stepsOf = (key, type) => steps(key).filter(([, s]) => s.type === type)
const notifies = () => WORKFLOWS.flatMap(key => stepsOf(key, 'notify').map(([id, s]) => ({ key, id, ...s })))
/** All the conditions in a filter, flattened through all, any and not. */
function conditions(filter) {
  if (!filter || typeof filter !== 'object') return []
  if (Array.isArray(filter.all)) return filter.all.flatMap(conditions)
  if (Array.isArray(filter.any)) return filter.any.flatMap(conditions)
  if (filter.not) return conditions(filter.not).map(c => ({ ...c, negated: true }))
  return filter.field ? [filter] : []
}
const triggerOf = key => {
  const triggers = workflows[key].definition.triggers
  assert.equal(triggers.length, 1, `${key} has one trigger`)
  return { type: triggers[0].type, conds: conditions(triggers[0].filter) }
}
const findCond = (conds, field, op) => conds.find(c => c.field === field && c.op === op && !c.negated)

// ---------------------------------------------------------------------------- the file as a whole
check('the file is one statement scoped to Parker, with no statement that removes anything', () => {
  for (const word of [/\bdrop\b/i, /\bdelete\s+from\b/i, /\btruncate\b/i]) assert.doesNotMatch(sql, word, `the file never says ${word.source}`)
  const ids = new Set(sql.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [])
  assert.deepEqual([...ids].sort(), [OWNER, PARKER].sort(), 'the only ids in the file are Parker and its owner')
})

check('every block the data file needs is there, once', () => {
  for (const tag of [...AGENTS.flatMap(k => [`prompt_${k}`, `agent_${k}`]), ...WORKFLOWS.map(k => `wf_${k}`), 'bt_phone_call', 'bt_free_estimate', 'settings_parker']) {
    assert.ok(blocks.has(tag), `$${tag}$`)
  }
  assert.ok(copy.length >= 40, `the copy was read (${copy.length} pieces)`)
})

// ---------------------------------------------------------------------------- brand rules on every piece
const DASHES = /[-‐-―−﹘﹣－]/
check('no copy has a dash or hyphen of any kind', () => {
  const bad = copy.filter(c => DASHES.test(c.text)).map(c => `${c.where}: ${c.text.match(new RegExp(`.{0,30}${DASHES.source}.{0,30}`))[0]}`)
  assert.deepEqual(bad, [])
})
check('no copy says general contractor', () => {
  assert.deepEqual(copy.filter(c => /general\s+contractor/i.test(c.text)).map(c => c.where), [])
})
check('no copy names the owner or reaches for the owner name fields', () => {
  assert.deepEqual(copy.filter(c => /\bjesse\b|owner_name|owner_first_name/i.test(c.text)).map(c => c.where), [])
})
check('no copy has a dollar sign', () => {
  assert.deepEqual(copy.filter(c => c.text.includes('$')).map(c => c.where), [])
})
check('copy uses only placeholders the render context gives', () => {
  const bad = []
  for (const c of copy) {
    for (const m of c.text.matchAll(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g)) {
      if (!PLACEHOLDERS[c.audience === 'customer' ? 'customer' : c.audience].includes(m[1])) bad.push(`${c.where}: {{${m[1]}}}`)
    }
  }
  assert.deepEqual(bad, [])
})

// ---------------------------------------------------------------------------- customer texts
check('every customer text that greets someone starts with {{greeting}}', () => {
  const greets = /^\s*(?:\{\{\s*greeting\s*\}\}|(?:hi|hello|hey|good\s+(?:morning|afternoon|evening))\b(?!,))/i
  const bad = customerTexts.filter(c => greets.test(c.text) && !c.text.startsWith('{{greeting}}')).map(c => `${c.where}: ${c.text.slice(0, 40)}`)
  assert.deepEqual(bad, [])
  assert.ok(customerTexts.some(c => c.text.startsWith('{{greeting}}')), 'the greeting is used')
})
check('no customer text uses a raw name field', () => {
  const bad = customerTexts.filter(c => /\{\{\s*(?:client\.)?(?:first_name|last_name|name)\s*\}\}/.test(c.text)).map(c => c.where)
  assert.deepEqual(bad, [])
})

// ---------------------------------------------------------------------------- prompts
check('the price line is in the lead qualifier prompt word for word', () => {
  assert.ok(prompts.lead_qualifier.includes(PRICE_LINE), PRICE_LINE)
})
check('every agent prompt texts for Parker Construction Co. and carries the price line, the services and the area', () => {
  for (const key of AGENTS) {
    const p = prompts[key]
    assert.ok(p.includes('texting for Parker Construction Co.'), `${key}: texting for Parker Construction Co.`)
    assert.ok(p.includes(PRICE_LINE), `${key}: the price line`)
    assert.ok(p.includes('a Parker representative'), `${key}: a Parker representative`)
    for (const fact of ['Murfreesboro', 'Smyrna', 'La Vergne', 'Eagleville', 'Rutherford County', 'Chattanooga', 'Cookeville', 'McMinnville',
      'remodeling and renovations', 'new homes', 'concrete and hardscaping', 'roofing', 'sport courts', 'outdoor living', 'decks', 'fences',
      'siding and exterior', 'HVAC', 'snow and salt']) {
      assert.ok(p.includes(fact), `${key}: ${fact}`)
    }
    assert.doesNotMatch(p, /\{\{\s*(?:company\.)?owner/i, `${key}: no owner placeholder`)
  }
})

// ---------------------------------------------------------------------------- agents
check('lead qualifier runs within the rules with the booking tools', () => {
  const lq = agents.lead_qualifier
  assert.equal(lq.autonomy, 'auto_within_rules')
  assert.deepEqual([...lq.tools].sort(), [...LEAD_TOOLS].sort())
})
check('lead qualifier guardrails: send window, no price, no owner name, no dashes, the caps and every escalation word', () => {
  const g = agents.lead_qualifier.guardrails
  assert.equal(g.business_hours_only, true)
  assert.equal(g.no_dashes, true, 'the worker rewrites or holds a draft with a dash, and holds general contractor')
  assert.equal(g.never_promise_price, true)
  assert.equal(g.never_name_owner, true)
  assert.equal(g.max_messages_per_client_per_day, 3)
  assert.equal(g.max_agent_texts_per_client_per_day, 10)
  for (const word of ESCALATE_WORDS) assert.ok(g.escalate_keywords.includes(word), `escalates on ${word}`)
})
check('follow up and client comms keep the same guardrails and stay drafts', () => {
  for (const key of ['follow_up', 'client_comms']) {
    assert.deepEqual(agents[key].guardrails, agents.lead_qualifier.guardrails, key)
    assert.ok(!('autonomy' in agents[key]) && !('tools' in agents[key]), `${key} keeps its autonomy (draft) and tools`)
  }
})

// ---------------------------------------------------------------------------- exact copy in place
check('speed to lead: the instant text and the three nudges, word for word', () => {
  const sms = stepsOf('speed_to_lead', 'send_sms').map(([, s]) => s.body)
  assert.deepEqual(sms, [INSTANT, NUDGE_2, NUDGE_3, NUDGE_4])
  const first = stepsOf('speed_to_lead', 'send_sms')[0][1]
  assert.equal(first.immediate, true, 'the first text goes any hour')
  for (const [, s] of stepsOf('speed_to_lead', 'send_sms').slice(1)) assert.ok(!s.immediate, 'nudges wait for the send window')
})
check('missed call text back, word for word', () => {
  assert.deepEqual(stepsOf('missed_call_text_back', 'send_sms').map(([, s]) => s.body), [MISSED_CALL])
})
check('call confirmation and reminder, word for word', () => {
  assert.equal(phoneCall.confirmation_sms, CALL_CONFIRMATION)
  assert.equal(phoneCall.reminder_sms, CALL_REMINDER)
  assert.ok(stepsOf('appointment_confirmation', 'send_sms').some(([, s]) => s.body === CALL_CONFIRMATION), 'the workflow sends it')
})
check('owner alerts: new lead and booked call, word for word, never the word stop', () => {
  const alert = n => `${n.title} ${n.body} {{link}}`
  const lead = notifies().filter(n => n.key === 'speed_to_lead')
  assert.equal(lead.length, 1)
  assert.equal(alert(lead[0]), NEW_LEAD_ALERT)
  const call = notifies().filter(n => n.key === 'appointment_confirmation' && n.title.startsWith('Call booked'))
  assert.equal(call.length, 1)
  assert.equal(alert(call[0]), BOOKED_CALL_ALERT)
  const stop = notifies().filter(n => /\bstop/i.test(`${n.title} ${n.body ?? ''}`)).map(n => `${n.key} ${n.id}`)
  assert.deepEqual(stop, [], 'a STOP reply opts 629 out at the carrier')
  for (const n of notifies()) {
    assert.ok(ALERT_KINDS.includes(n.kind), `${n.key} ${n.id}: kind ${n.kind} is texted to the owner`)
    assert.ok(!('link' in n), `${n.key} ${n.id}: no link of its own (not rendered); the client link reaches the takeover reply`)
  }
})

// ---------------------------------------------------------------------------- workflow shape (plan Task 10 and its review notes)
check('speed to lead v2: new leads from the four channels, not current clients; a client the owner took over still alerts', () => {
  const { type, conds } = triggerOf('speed_to_lead')
  assert.equal(type, 'lead.captured')
  assert.deepEqual([...findCond(conds, 'event.lead_channel', 'in').value].sort(), [...LEAD_CHANNELS].sort())
  assert.ok(findCond(conds, 'event.has_open_job', 'is_false'), 'has_open_job not true')
  assert.ok(!conds.some(c => c.field === 'client.tags'), 'no tag keeps the owner from hearing about a new request')
  const def = workflows.speed_to_lead.definition
  assert.equal(def.settings.goal.event, 'appointment.booked')
  assert.equal(def.settings.stop_on_reply, true)
  assert.equal(def.settings.allow_multiple_active, true, 'a repeat request while a run waits still alerts (the route ends it after the alert)')
  assert.equal(def.settings.stop_when_lead_closes, true, 'a lead that closes ends its nudges (fh_leads_end_nudges, 20261202091000)')
  for (const [, s] of steps('speed_to_lead')) assert.ok(!['call', 'send_email'].includes(s.type), `no ${s.type} step`)
})
check('speed to lead v2: the alert first; a client the owner took over stops there; then the agent_lead tag and the route', () => {
  const def = workflows.speed_to_lead.definition
  const first = def.steps[def.start]
  assert.deepEqual([first.type, first.kind], ['notify', 'new_lead'], 'the owner alert is the first step')
  const handled = def.steps[first.next]
  assert.equal(handled.type, 'branch')
  const took = handled.branches.find(b => conditions(b.filter).some(c => c.field === 'client.tags' && c.op === 'contains' && c.value === 'owner_handling'))
  assert.ok(took, 'branches on owner_handling')
  assert.equal(def.steps[took.next].type, 'end', 'a client the owner took over gets nothing more')
  const tag = def.steps[handled.else]
  assert.deepEqual([tag.type, tag.tag], ['add_tag', 'agent_lead'])
  const route = def.steps[tag.next]
  assert.equal(route.type, 'branch')
  const office = route.branches.find(b => conditions(b.filter).some(c => c.field === 'event.lead_channel' && [c.value].flat().includes('office_line')))
  const agent = def.steps[office.next]
  assert.deepEqual([agent.type, agent.agent_key, agent.mode], ['agent', 'lead_qualifier', 'auto'], 'the office line lead gets lead_qualifier in auto right away')
  const forms = route.branches.filter(b => conditions(b.filter).some(c => [c.value].flat().includes('website') && [c.value].flat().includes('meta')))
  const fresh = forms.find(b => conditions(b.filter).some(c => c.field === 'event.is_new_lead' && c.op === 'is_true'))
  assert.ok(fresh, 'the canned first text needs a new lead')
  assert.equal(def.steps[fresh.next].body, INSTANT)
  assert.ok(route.branches.indexOf(fresh) < route.branches.indexOf(forms.find(b => b !== fresh) ?? fresh), 'a new lead is matched first')
  for (const b of forms.filter(b => b !== fresh)) assert.notEqual(def.steps[b.next].type, 'send_sms', 'a repeat request gets no canned text')
  assert.ok(!route.branches.some(b => conditions(b.filter).some(c => [c.value].flat().includes('voicemail'))), 'voicemail gets no first text here (missed call text back sent one)')
})
check('lead qualifier ai v2: open leads only, never owner_handling, active_client or needs_owner; a one minute wait, then lead_qualifier auto', () => {
  const { type, conds } = triggerOf('lead_qualifier_ai')
  assert.equal(type, 'message.inbound')
  assert.ok(findCond(conds, 'lead.id', 'exists'), 'an open lead')
  const without = conds.filter(c => c.field === 'client.tags' && c.op === 'not_contains').map(c => c.value).sort()
  for (const tag of ['active_client', 'needs_owner', 'owner_handling']) assert.ok(without.includes(tag), tag)
  const def = workflows.lead_qualifier_ai.definition
  const wait = def.steps[def.start]
  assert.deepEqual([wait.type, wait.duration, wait.business_hours ?? false], ['wait', 'PT1M', false], 'a burst of texts becomes one run')
  const agent = def.steps[wait.next]
  assert.deepEqual([agent.type, agent.agent_key, agent.mode], ['agent', 'lead_qualifier', 'auto'])
  assert.equal(def.settings.allow_multiple_active, false, 'the waiting run keeps a second one out')
  assert.equal(def.settings.stop_on_reply, false, 'a second text does not end the waiting run')
})
check('missed call text back v2: includes canceled, alerts only for a known party', () => {
  const { type, conds } = triggerOf('missed_call_text_back')
  assert.equal(type, 'call.inbound')
  const statuses = findCond(conds, 'event.call_status', 'in').value
  for (const s of ['no-answer', 'busy', 'missed', 'voicemail', 'failed', 'canceled']) assert.ok(statuses.includes(s), s)
  const branch = stepsOf('missed_call_text_back', 'branch')[0][1]
  const known = conditions(branch.branches[0].filter).find(c => c.field === 'client.known_party')
  assert.ok(known, 'branches on client.known_party')
  assert.equal(workflows.missed_call_text_back.definition.steps[branch.branches[0].next].type, 'notify')
  assert.notEqual(workflows.missed_call_text_back.definition.steps[branch.else].type, 'notify', 'an unknown caller alerts nobody here')
})
check('existing client request: open job, one new_lead alert, no customer text', () => {
  const { type, conds } = triggerOf('existing_client_request')
  assert.equal(type, 'lead.captured')
  assert.ok(findCond(conds, 'event.has_open_job', 'is_true'))
  const [, n] = stepsOf('existing_client_request', 'notify')[0]
  assert.equal(n.kind, 'new_lead')
  assert.ok(n.title.startsWith('Request from current client {{name}}'))
  assert.equal(stepsOf('existing_client_request', 'send_sms').length + stepsOf('existing_client_request', 'send_email').length, 0)
})
check('call reschedule: a missed booked call starts lead_qualifier in auto with instructions', () => {
  const { type } = triggerOf('call_reschedule')
  assert.equal(type, 'call.bridge_missed')
  const [, agent] = stepsOf('call_reschedule', 'agent')[0]
  assert.deepEqual([agent.agent_key, agent.mode], ['lead_qualifier', 'auto'])
  assert.match(agent.instructions, /apolog/i)
})
check('appointment confirmation v2: every booking, texts by booking type, no email, owner alert kind appointment', () => {
  const { type, conds } = triggerOf('appointment_confirmation')
  assert.equal(type, 'appointment.booked')
  assert.ok(findCond(conds, 'event.source', 'neq')?.value === 'jobber', "Jobber's own mirrored visits are left to Jobber")
  assert.equal(stepsOf('appointment_confirmation', 'send_email').length, 0)
  for (const [, s] of stepsOf('appointment_confirmation', 'send_sms')) {
    assert.ok(s.body.includes('{{appointment.start_local}}'), 'the time comes from the database')
    assert.equal(s.immediate, true, 'a confirmation goes out right away')
  }
  for (const [, n] of stepsOf('appointment_confirmation', 'notify')) assert.equal(n.kind, 'appointment')
})

// ---------------------------------------------------------------------------- booking type and settings
check('phone call booking type as the plan sets it', () => {
  const want = { key: 'phone_call', name: 'Phone call with a Parker representative', duration_min: 15, location_mode: 'phone', min_notice_hours: 2,
    max_days_ahead: 7, max_per_day: 20, buffer_after_min: 15, reminder_offsets_min: [60] }
  for (const [k, v] of Object.entries(want)) assert.deepEqual(phoneCall[k], v, k)
  const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri']
  assert.deepEqual(Object.keys(phoneCall.availability).sort(), [...weekdays, 'sat', 'sun'].sort())
  for (const d of weekdays) assert.deepEqual(phoneCall.availability[d], [['08:30', '18:00']], d)
  assert.deepEqual([phoneCall.availability.sat, phoneCall.availability.sun], [[], []])
})
check('no call or visit slot falls in the owner alert quiet hours (9 pm to 7 am)', () => {
  for (const type of [phoneCall, freeEstimate]) {
    for (const [day, windows] of Object.entries(type.availability)) {
      for (const [from, to] of windows) assert.ok(from >= '07:00' && to <= '21:00', `${type.key} ${day} ${from} to ${to}`)
    }
  }
})
check('free estimate visits: weekdays 8:30 to 5:30 on the hour from 8:30, 9 a day so the whole day lists; nothing else changes', () => {
  assert.deepEqual(Object.keys(freeEstimate).sort(), ['availability', 'key', 'max_per_day', 'slot_interval_min'])
  assert.equal(freeEstimate.key, 'free_estimate')
  assert.equal(freeEstimate.slot_interval_min, 60)
  assert.equal(freeEstimate.max_per_day, 9)
  for (const d of ['mon', 'tue', 'wed', 'thu', 'fri']) assert.deepEqual(freeEstimate.availability[d], [['08:30', '17:30']], d)
  assert.deepEqual([freeEstimate.availability.sat, freeEstimate.availability.sun], [[], []])
})
check('settings: the owner alert phone and the owner notified', () => {
  assert.equal(settings.owner_alert_phone, OWNER_PHONE)
  assert.equal(settings.owner_notify_user_id, OWNER)
})

if (failures.length) {
  console.log(`${checks - failures.length} of ${checks} Parker copy checks passed, ${failures.length} failed: ${failures.join('; ')}`)
  process.exitCode = 1
} else {
  console.log(`${checks} Parker copy checks passed.`)
}
