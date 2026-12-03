import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { PGlite } from "@electric-sql/pglite"
import { DEFAULT_CLUB_BUFFER_DAYS, DEFAULT_REMINDERS_PER_TASK, DEFAULT_SILENCE_PROTOCOL, DEFAULT_TASK_DUE_DAYS } from "../src/data/settingsDefaults.ts"

const migration = new URL("../supabase/migrations/20261202000100_platypus_data_pilot.sql", import.meta.url)
const clubRulesMigration = new URL("../supabase/migrations/20261203000100_platypus_club_rules.sql", import.meta.url)
const issuer = "https://auth.example.test/auth/v1"
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const schools = [
  { id: uuid(1), name: "Harbor Academy", slug: "harbor" },
  { id: uuid(2), name: "Summit Academy", slug: "summit" },
]
const robotics = uuid(11), arts = uuid(12), chess = uuid(13), cycling = uuid(14)
const clubs = [
  { id: robotics, school: schools[0], name: "Robotics", slug: "robotics" },
  { id: arts, school: schools[0], name: "Arts", slug: "arts" },
  { id: chess, school: schools[1], name: "Chess", slug: "chess" },
  { id: cycling, school: schools[1], name: "Cycling", slug: "cycling" },
]
const arden = { id: uuid(21), subject: uuid(31), name: "Arden Example" }
const belen = { id: uuid(22), subject: uuid(32), name: "Belen Example" }
const casey = { id: uuid(23), subject: uuid(33), name: "Casey Example" }
const ardenRobotics = uuid(41), belenRobotics = uuid(42), belenChess = uuid(43), caseyArts = uuid(44), caseyCycling = uuid(45)
const roboticsPresident = uuid(61), roboticsMember = uuid(62), chessMember = uuid(63)
const artsVicePresident = uuid(64), cyclingPresident = uuid(65), artsPresident = uuid(66)
const roles = [
  { id: roboticsPresident, club: robotics, name: "Robotics president", permission: "president", workFunction: "leadership" },
  { id: roboticsMember, club: robotics, name: "Robotics participant", permission: "member", workFunction: "general" },
  { id: chessMember, club: chess, name: "Chess player", permission: "member", workFunction: "general" },
  { id: artsVicePresident, club: arts, name: "Arts vice president", permission: "vice_president", workFunction: "leadership" },
  { id: cyclingPresident, club: cycling, name: "Cycling president", permission: "president", workFunction: "leadership" },
  { id: artsPresident, club: arts, name: "Arts president", permission: "president", workFunction: "leadership" },
]
const memberships = [
  { id: ardenRobotics, club: robotics, user: arden, roleIds: [roboticsPresident] },
  { id: belenRobotics, club: robotics, user: belen, roleIds: [roboticsMember] },
  { id: belenChess, club: chess, user: belen, roleIds: [chessMember] },
  { id: caseyArts, club: arts, user: casey, roleIds: [artsVicePresident, artsPresident] },
  { id: caseyCycling, club: cycling, user: casey, roleIds: [cyclingPresident] },
]
const defaultPreferences = { locale: "en", theme: "system", timeZone: "UTC", version: 0 }
const { presidentDay, reassignDay, retroDay } = DEFAULT_SILENCE_PROTOCOL
const defaultRules = {
  clubBufferBusinessDays: DEFAULT_CLUB_BUFFER_DAYS,
  taskDueDays: DEFAULT_TASK_DUE_DAYS,
  maxRemindersPerTask: DEFAULT_REMINDERS_PER_TASK,
  reminderMode: null,
  silenceProtocol: { presidentDay, reassignDay, retroDay },
  version: 0,
}
const denied = { code: "42501" }
const invalid = { code: "22023" }

async function prepare(db) {
  // Emulate the database-facing Supabase roles and claims accessor in memory.
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create function auth.jwt() returns jsonb
      language sql stable set search_path = pg_catalog as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
      $$;
    grant usage on schema auth to anon, authenticated, service_role;
  `)
  await db.exec(await readFile(migration, "utf8"))
  await db.exec(await readFile(clubRulesMigration, "utf8"))
  for (const school of schools) {
    await db.query("insert into platypus_private.schools (id, name, slug) values ($1, $2, $3)", [school.id, school.name, school.slug])
  }
  for (const club of clubs) {
    await db.query("insert into platypus_private.clubs (id, school_id, name, slug) values ($1, $2, $3, $4)", [club.id, club.school.id, club.name, club.slug])
  }
  for (const role of roles) {
    await db.query("insert into platypus_private.club_roles (id, club_id, name, permission_key, work_function) values ($1, $2, $3, $4, $5)",
      [role.id, role.club, role.name, role.permission, role.workFunction])
  }
  for (const user of [arden, belen, casey]) {
    await db.query("insert into platypus_private.users (id, display_name) values ($1, $2)", [user.id, user.name])
    await db.query("insert into platypus_private.identities (issuer, subject, user_id) values ($1, $2, $3)", [issuer, user.subject, user.id])
  }
  for (const membership of memberships) {
    await db.query("insert into platypus_private.memberships (id, club_id, user_id) values ($1, $2, $3)", [membership.id, membership.club, membership.user.id])
    for (const roleId of membership.roleIds) await addRoleTerm(db, membership.club, membership.id, roleId)
  }
}

function addRoleTerm(db, clubId, membershipId, roleId) {
  return db.query("insert into platypus_private.role_terms (club_id, membership_id, role_id) values ($1, $2, $3)", [clubId, membershipId, roleId])
}

function endRoleTerm(db, membershipId, roleId) {
  return db.query("update platypus_private.role_terms set ended_at = clock_timestamp() where membership_id = $1 and role_id = $2 and ended_at is null", [membershipId, roleId])
}

async function runAs(db, role, claims, check) {
  // Role names come only from the fixed Supabase roles in these tests.
  await db.exec(`set role ${role}`)
  try {
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)])
    return await check()
  } finally {
    await db.exec("reset role; reset request.jwt.claims")
  }
}

test("pilot migration enforces access and data integrity in PostgreSQL", async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await prepare(db)

  const asUser = (user, check, authIssuer = issuer) => runAs(db, "authenticated", { iss: authIssuer, sub: user.subject }, check)
  async function value(sql, params = []) {
    const result = await db.query(sql, params)
    assert.equal(result.rows.length, 1)
    return result.rows[0].value
  }
  const bootstrap = () => value("select public.platypus_pilot_bootstrap() as value")
  const getClub = clubId => value("select public.platypus_pilot_get_club($1::uuid) as value", [clubId])
  const createTask = (clubId, title, assigneeId, dueOn, requestId) => value(
    "select public.platypus_pilot_create_task($1::uuid, $2::text, $3::uuid, $4::date, $5::uuid) as value",
    [clubId, title, assigneeId, dueOn, requestId],
  )
  const savePreferences = (locale, theme, timeZone, version) => value(
    "select public.platypus_pilot_save_preferences($1::text, $2::text, $3::text, $4::integer) as value",
    [locale, theme, timeZone, version],
  )
  const getRules = clubId => value("select public.platypus_pilot_get_club_rules($1::uuid) as value", [clubId])
  const saveRules = (clubId, version, buffer = 6, privateDay = presidentDay) => value(
    "select public.platypus_pilot_save_club_rules($1::uuid,$2::int,$3::int,$4::int,$5::int,$6::text,$7::int,$8::int,$9::int) as value",
    [clubId, version, buffer, defaultRules.taskDueDays, defaultRules.maxRemindersPerTask, "auto_email", privateDay, reassignDay, retroDay],
  )

  await t.test("club rules share Preview 21 defaults, keep clubs separate and reject stale or unauthorized saves", async () => {
    await runAs(db, "anon", {}, () => assert.rejects(() => getRules(robotics), denied))
    await asUser(arden, async () => {
      assert.deepEqual(await getRules(robotics), { canEdit: true, rules: defaultRules })
      await assert.rejects(() => getRules(arts), denied)
      await assert.rejects(() => saveRules(arts, 0), denied)
      await assert.rejects(() => db.query("select * from platypus_private.club_settings"), denied)
      await assert.rejects(() => saveRules(robotics, 0, 6, reassignDay), invalid)
      const first = await saveRules(robotics, 0)
      assert.deepEqual(first, { canEdit: true, rules: { ...defaultRules, clubBufferBusinessDays: 6, reminderMode: "auto_email", version: 1 } })
      await assert.rejects(() => saveRules(robotics, 0, 9), { code: "40001" })
      const second = await saveRules(robotics, 1, 8)
      assert.equal(second.rules.version, 2)
      await assert.rejects(() => saveRules(robotics, 1, 9), { code: "40001" })
    })
    await asUser(belen, async () => {
      assert.deepEqual(await getRules(robotics), { canEdit: false, rules: { ...defaultRules, clubBufferBusinessDays: 8, reminderMode: "auto_email", version: 2 } })
      assert.deepEqual(await getRules(chess), { canEdit: false, rules: defaultRules })
      await assert.rejects(() => saveRules(robotics, 2), denied)
    })
    await asUser(casey, async () => {
      assert.deepEqual(await getRules(arts), { canEdit: true, rules: defaultRules })
      await assert.rejects(() => getRules(robotics), denied)
    })
  })

  await t.test("anonymous and unmapped identities cannot read, and private tables require privileged access", async () => {
    for (const role of ["anon", "service_role"]) {
      await runAs(db, role, {}, async () => {
        await assert.rejects(bootstrap, denied)
        await assert.rejects(() => db.query("select id from platypus_private.tasks"), denied)
      })
    }
    await asUser(arden, () => assert.rejects(bootstrap, denied), "https://wrong-issuer.example.test/auth/v1")
    await asUser(arden, async () => {
      await assert.rejects(() => db.query("select user_id from platypus_private.user_preferences"), denied)
      await assert.rejects(() => db.query("update platypus_private.tasks set title = $1", ["Direct edit"]), denied)
    })
  })

  await t.test("members see only their clubs even within a school and inherit no school-wide access", async () => {
    await asUser(arden, async () => {
      assert.deepEqual((await bootstrap()).clubs, [
        { id: robotics, name: "Robotics", schoolName: "Harbor Academy", canCreateTask: true },
      ])
      const club = await getClub(robotics)
      assert.deepEqual(club.members.map(member => member.id).sort(), [ardenRobotics, belenRobotics])
      assert.deepEqual(club.tasks, [])
      await assert.rejects(() => getClub(arts), denied)
      await assert.rejects(() => getClub(chess), denied)
      await assert.rejects(() => getClub(cycling), denied)
    })
    await asUser(belen, async () => {
      const { clubs: visibleClubs } = await bootstrap()
      assert.deepEqual(visibleClubs.map(club => club.id).sort(), [robotics, chess])
      assert.ok(visibleClubs.every(club => club.canCreateTask === false))
      assert.deepEqual((await getClub(chess)).members.map(member => member.id), [belenChess])
    })
    await asUser(casey, async () => {
      const { clubs: visibleClubs } = await bootstrap()
      assert.deepEqual(visibleClubs.map(club => club.id).sort(), [arts, cycling])
      assert.ok(visibleClubs.every(club => club.canCreateTask === true))
      await assert.rejects(() => getClub(robotics), denied)
    })
  })

  const requestId = uuid(51)
  const title = "Label practice kits"
  const dueOn = "2027-02-15"
  const makeRoboticsTask = () => createTask(robotics, title, belenRobotics, dueOn, requestId)

  await t.test("members cannot create tasks and leads can assign only active memberships in the current club", async () => {
    await asUser(belen, () => assert.rejects(makeRoboticsTask, denied))
    await asUser(casey, () => assert.rejects(makeRoboticsTask, denied))
    await asUser(arden, async () => {
      await assert.rejects(() => createTask(robotics, title, caseyArts, dueOn, requestId), invalid)
      await assert.rejects(() => createTask(robotics, title, belenChess, dueOn, requestId), invalid)
      await assert.rejects(() => createTask(robotics, title, belen.id, dueOn, requestId), invalid)
      const created = await makeRoboticsTask()
      assert.deepEqual(created, {
        id: created.id, title, assigneeId: belenRobotics, dueOn, status: "todo", version: 1,
      })
      assert.match(created.id, /^[\da-f-]{36}$/i)
      assert.deepEqual((await getClub(robotics)).tasks, [created])
    })
    await asUser(belen, async () => assert.equal((await getClub(robotics)).tasks[0].assigneeId, belenRobotics))
    await assert.rejects(
      () => db.query("update platypus_private.tasks set assignee_membership_id = $1 where club_id = $2", [belenChess, robotics]),
      { code: "23503" },
    )
    await asUser(casey, async () => {
      await assert.rejects(() => getClub(robotics), denied)
      const created = await createTask(arts, "Sort poster supplies", null, null, uuid(52))
      assert.equal(created.assigneeId, null)
      assert.equal(created.dueOn, null)
      assert.deepEqual((await getClub(arts)).tasks, [created])
      assert.deepEqual((await getClub(cycling)).tasks, [])
    })
  })

  await t.test("an exact replay returns the original task and a changed payload cannot reuse its request key", async () => {
    await asUser(arden, async () => {
      const [original] = (await getClub(robotics)).tasks
      assert.deepEqual(await makeRoboticsTask(), original)
      assert.deepEqual(await createTask(robotics, ` \t${title} `, belenRobotics, dueOn, requestId), original)
      await assert.rejects(() => createTask(robotics, "A different task", belenRobotics, dueOn, requestId), invalid)
      await assert.rejects(() => createTask(robotics, title, belenRobotics, null, requestId), invalid)
      assert.deepEqual((await getClub(robotics)).tasks, [original])
    })
    await asUser(casey, async () => {
      const sameRequest = uuid(53)
      const artsTask = await createTask(arts, "Reserve a room", caseyArts, null, sameRequest)
      const cyclingTask = await createTask(cycling, "Reserve a room", caseyCycling, null, sameRequest)
      assert.notEqual(artsTask.id, cyclingTask.id)
      assert.deepEqual(await createTask(arts, "Reserve a room", caseyArts, null, sameRequest), artsTask)
      assert.deepEqual(await createTask(cycling, "Reserve a room", caseyCycling, null, sameRequest), cyclingTask)
    })
  })

  await t.test("preferences are account-specific and conflicting versions preserve the saved value", async () => {
    await asUser(arden, async () => {
      assert.deepEqual((await bootstrap()).preferences, defaultPreferences)
      const saved = await savePreferences("en-US", "dark", "America/Phoenix", 0)
      assert.deepEqual(saved, { locale: "en-US", theme: "dark", timeZone: "America/Phoenix", version: 1 })
      await assert.rejects(() => savePreferences("en", "light", "UTC", 0), { code: "40001" })
      assert.deepEqual((await bootstrap()).preferences, saved)
    })
    await asUser(belen, async () => {
      assert.deepEqual((await bootstrap()).preferences, defaultPreferences)
      assert.deepEqual(await savePreferences("en", "light", "UTC", 0), { ...defaultPreferences, theme: "light", version: 1 })
    })
    await asUser(arden, async () => {
      assert.deepEqual((await bootstrap()).preferences, { locale: "en-US", theme: "dark", timeZone: "America/Phoenix", version: 1 })
      await assert.rejects(() => savePreferences("en", "system", "Invalid/Zone", 1), invalid)
      const saved = await savePreferences("en", "system", "UTC", 1)
      assert.deepEqual(saved, { ...defaultPreferences, version: 2 })
      await assert.rejects(() => savePreferences("en", "dark", "UTC", 1), { code: "40001" })
      assert.deepEqual((await bootstrap()).preferences, saved)
    })
  })

  await t.test("revoking a role or a membership takes effect for the same authenticated identity", async () => {
    await db.query("update platypus_private.memberships set status = 'inactive' where id = $1", [belenRobotics])
    await asUser(belen, async () => {
      await assert.rejects(() => getClub(robotics), denied)
      assert.deepEqual((await bootstrap()).clubs.map(club => club.id), [chess])
    })
    await asUser(arden, async () => {
      const club = await getClub(robotics)
      assert.deepEqual(club.members.map(member => member.id), [ardenRobotics])
      await assert.rejects(() => createTask(robotics, "New assignment", belenRobotics, dueOn, uuid(54)), invalid)
      assert.deepEqual(await makeRoboticsTask(), club.tasks[0])
    })
    await endRoleTerm(db, ardenRobotics, roboticsPresident)
    await asUser(arden, async () => {
      assert.equal((await getClub(robotics)).tasks.length, 1)
      assert.equal((await bootstrap()).clubs[0].canCreateTask, false)
      await assert.rejects(makeRoboticsTask, denied)
      await assert.rejects(() => createTask(robotics, "New task after role ended", null, null, uuid(55)), denied)
    })
  })

  await t.test("renaming leadership and member roles preserves their database permissions", async () => {
    await db.query("update platypus_private.club_roles set name = $1, work_function = $2 where id = $3", ["Ride coordinator", "logistics", cyclingPresident])
    await db.query("update platypus_private.club_roles set name = $1, work_function = $2 where id = $3", ["President", "leadership", chessMember])
    await asUser(casey, async () => {
      assert.equal((await bootstrap()).clubs.find(club => club.id === cycling)?.canCreateTask, true)
      const created = await createTask(cycling, "Check tire pumps", caseyCycling, null, uuid(56))
      assert.equal(created.title, "Check tire pumps")
    })
    await asUser(belen, async () => {
      assert.equal((await bootstrap()).clubs.find(club => club.id === chess)?.canCreateTask, false)
      await assert.rejects(() => createTask(chess, "Check chess clocks", belenChess, null, uuid(57)), denied)
    })
  })

  await t.test("two roles can coexist in one club and each seat belongs only to that club", async () => {
    await assert.rejects(() => addRoleTerm(db, robotics, ardenRobotics, artsPresident), { code: "23503" })
    const belenArts = uuid(46)
    await db.query("insert into platypus_private.memberships (id, club_id, user_id) values ($1, $2, $3)", [belenArts, arts, belen.id])
    await assert.rejects(() => addRoleTerm(db, arts, belenArts, artsPresident), { code: "23505" })
    await endRoleTerm(db, caseyArts, artsPresident)
    await asUser(casey, async () => {
      assert.equal((await bootstrap()).clubs.find(club => club.id === arts)?.canCreateTask, true)
      const created = await createTask(arts, "Collect paint brushes", caseyArts, null, uuid(58))
      assert.equal(created.title, "Collect paint brushes")
    })
    await endRoleTerm(db, caseyArts, artsVicePresident)
    await asUser(casey, async () => {
      assert.equal((await bootstrap()).clubs.find(club => club.id === arts)?.canCreateTask, false)
      assert.ok((await getClub(arts)).tasks.length > 0)
      await assert.rejects(() => createTask(arts, "Get poster paper", caseyArts, null, uuid(59)), denied)
      assert.equal((await bootstrap()).clubs.find(club => club.id === cycling)?.canCreateTask, true)
    })
  })
})
