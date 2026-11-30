// Push tokens for the phone app (20261130120000_native_push_tokens.sql).
// Applies the migration twice in a disposable PGlite database and checks
// that a signed in person registers and reads only their own phone, that a
// second person signing in on the same phone takes the token over, that a
// token can be released with or without a session, that nobody writes the
// table directly, and that a malformed token is refused.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { auditDatabase, auditRoles } from './audit-database.mjs'

const MIGRATION = '20261130120000_native_push_tokens.sql'
const db = await auditDatabase('nativepush')
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let checks = 0
const equal = (a, b, label) => { assert.deepEqual(a, b, label); checks++; console.log(`PASS ${label}`) }
const denied = async (sql, params, label) => { await assert.rejects(() => db.query(sql, params)); checks++; console.log(`PASS ${label}`) }
const as = async user => {
  await db.query('reset role')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ? id(user) : ''])
  await db.query(user ? 'set role authenticated' : 'set role anon')
}
const owner = async token => {
  await db.query('reset role')
  return (await db.query('select user_id, platform from public.fh_native_push_tokens where token = $1', [token])).rows[0] ?? null
}

const JESSE = 1, CREW = 2
const PHONE = 'ExponentPushToken[aaaaBBBBccccDDDD1234]'
const TABLET = 'ExpoPushToken[tablet_token-01]'

try {
  const migration = await readFile(new URL(`../supabase/migrations/${MIGRATION}`, import.meta.url), 'utf8')
  equal(/\b(delete|drop|truncate)\b/i.test(migration), false, 'the migration holds no word that asks the owner for approval')

  await db.exec(`${auditRoles}
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema public, auth to authenticated, anon;
  `)
  await db.exec(migration)
  await db.exec(migration)
  equal(true, true, 'the migration runs twice')

  await as(JESSE)
  await db.query('select public.fh_claim_native_push_token($1, $2)', [PHONE, 'ios'])
  await db.query('select public.fh_claim_native_push_token($1, $2)', [TABLET, 'ios'])
  equal((await db.query('select token from public.fh_native_push_tokens order by token')).rows.map(r => r.token), [TABLET, PHONE], 'a signed in person registers and reads their own phones')

  await as(CREW)
  equal((await db.query('select token from public.fh_native_push_tokens')).rows, [], "nobody reads another person's phone tokens")
  await db.query('select public.fh_claim_native_push_token($1, $2)', [PHONE, 'ios'])
  equal(await owner(PHONE), { user_id: id(CREW), platform: 'ios' }, 'a second person signing in on the same phone takes the token over')
  equal(await owner(TABLET), { user_id: id(JESSE), platform: 'ios' }, "the first person's other phone is untouched")

  await as(CREW)
  await denied('insert into public.fh_native_push_tokens(token, user_id, platform) values ($1, $2, $3)', ['ExponentPushToken[x]', id(CREW), 'ios'], 'the table cannot be written directly')
  await denied('update public.fh_native_push_tokens set user_id = $1', [id(CREW)], 'tokens cannot be moved by writing the table')
  await denied('select public.fh_claim_native_push_token($1, $2)', ['https://evil.example/x', 'ios'], 'a malformed token is refused')
  await denied('select public.fh_claim_native_push_token($1, $2)', ['ExponentPushToken[abc]', 'windows'], 'an unknown platform is refused')

  await as(null)
  await denied('select public.fh_claim_native_push_token($1, $2)', ['ExponentPushToken[abc]', 'ios'], 'registering needs a session')
  await db.query('select public.fh_release_native_push_token($1)', [PHONE])
  equal(await owner(PHONE), { user_id: null, platform: 'ios' }, 'a phone can release its token without a session')

  await as(JESSE)
  await db.query('select public.fh_release_native_push_token($1)', [TABLET])
  equal(await owner(TABLET), { user_id: null, platform: 'ios' }, 'signing out releases the token')
  await as(JESSE)
  equal((await db.query('select token from public.fh_native_push_tokens')).rows, [], 'a released token belongs to nobody')

  console.log(`${checks} native push checks passed.`)
} finally { await db.close() }
