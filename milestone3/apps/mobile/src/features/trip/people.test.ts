import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Member, TripView } from '@waymark/contracts'
import { RequestError } from '../../platform/api'
import { memberNames } from './model'
import {
  applyPolicyOf, decideAccess, isArchived, isOrganizer, organizerIdOf, organizerOnlyNote, otherMembers, personLabel, personLabels, resolvePerson, roleFailure, roleLabel, roleOf,
} from './people'

const members: Member[] = [{ id: 'mia', name: 'Mia', role: 'organizer' }, { id: 'alex', name: 'Alex', role: 'member' }]
const former: Member[] = [{ id: 'ben', name: 'Ben' }]
const view = (extra: Partial<TripView['trip']> = {}, rest: Partial<TripView> = {}) => ({
  trip: { id: 't', name: 'Taipei', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22', creatorId: 'mia', organizerId: 'mia', ...extra },
  members, formerMembers: former, ...rest,
}) as TripView

test('a member id is looked up in the members first, then in the people who left', () => {
  const people = { members, formerMembers: former }
  assert.deepEqual(resolvePerson(people, 'alex'), { id: 'alex', name: 'Alex', label: 'Alex', former: false, known: true })
  assert.deepEqual(resolvePerson(people, 'ben'), { id: 'ben', name: 'Ben', label: 'Ben (left)', former: true, known: true })
  assert.deepEqual(resolvePerson(people, 'zed'), { id: 'zed', name: 'Former member', label: 'Former member', former: true, known: false })
})

test('someone who is both a member again and in formerMembers is a member', () => {
  assert.equal(personLabel({ members, formerMembers: [{ id: 'alex', name: 'Old Alex' }] }, 'alex'), 'Alex')
})

test('no formerMembers at all is fine', () => {
  assert.equal(personLabel({ members }, 'ben'), 'Former member')
  assert.equal(personLabel({ members }, 'mia'), 'Mia')
})

test('names are joined with their left marks, for split groups and confirmations', () => {
  const v = view()
  assert.equal(personLabels(v, ['alex', 'ben', 'zed']), 'Alex · Ben (left) · Former member')
  assert.equal(memberNames(v, ['mia', 'ben']), 'Mia · Ben (left)')
  assert.equal(personLabels(v, ['alex', 'ben'], ', '), 'Alex, Ben (left)')
  assert.equal(personLabels(v, []), '')
})

test('the organizer is read from the member role, else the trip, else the creator', () => {
  assert.equal(roleOf(view(), 'mia'), 'organizer')
  assert.equal(roleOf(view(), 'alex'), 'member')
  // A trip from before roles: no role on the members, no organizerId: the creator organizes.
  const old = { trip: { creatorId: 'alex' }, members: [{ id: 'mia', name: 'Mia' }, { id: 'alex', name: 'Alex' }] } as TripView
  assert.equal(organizerIdOf(old), 'alex')
  assert.equal(roleOf(old, 'alex'), 'organizer')
  assert.equal(roleOf(old, 'mia'), 'member')
  assert.equal(isOrganizer(view(), 'mia'), true)
  assert.equal(isOrganizer(view(), 'alex'), false)
  assert.equal(roleLabel('organizer'), 'Organizer')
  assert.equal(roleLabel('member'), 'Member')
  assert.deepEqual(otherMembers(view(), 'mia').map((member) => member.id), ['alex'])
})

test('under the default policy anyone may apply or keep a change', () => {
  assert.equal(applyPolicyOf(view()), 'anyone')
  assert.deepEqual(decideAccess(view(), 'alex'), { allowed: true })
  assert.deepEqual(decideAccess(view({ applyPolicy: 'anyone' }), 'alex'), { allowed: true })
})

test('under the organizer policy only the organizer may apply or keep a change, and a member is told who can', () => {
  const strict = view({ applyPolicy: 'organizer' })
  assert.deepEqual(decideAccess(strict, 'mia'), { allowed: true })
  assert.deepEqual(decideAccess(strict, 'alex'), { allowed: false, note: 'Only the organizer, Mia, can apply or keep changes' })
  assert.equal(organizerOnlyNote({ ...strict, members: [{ id: 'alex', name: 'Alex' }] }), 'Only the organizer can apply or keep changes')
})

test('an archived trip is read only', () => {
  assert.equal(isArchived(view()), false)
  assert.equal(isArchived(view({ archived: true })), true)
  assert.equal(isArchived(null), false)
})

test('the server\'s role refusals are put in the words of the screen they came from', () => {
  const only = new RequestError(403, { code: 'ORGANIZER_ONLY', message: 'Only the organizer can do this.' })
  const archived = new RequestError(409, { code: 'TRIP_ARCHIVED', message: 'archived' })
  const strict = view({ applyPolicy: 'organizer' })
  assert.equal(roleFailure(only, strict, 'decide'), 'Only the organizer, Mia, can apply or keep changes.')
  assert.equal(roleFailure(only, strict, 'manage'), 'Only the organizer can do this.')
  assert.equal(roleFailure(only, null), 'Only the organizer can do this.')
  assert.match(roleFailure(archived, strict) ?? '', /archived and read only/)
  assert.equal(roleFailure(new RequestError(422, { code: 'INVALID_INPUT', message: 'x' }), strict), null)
  assert.equal(roleFailure(new Error('x'), strict), null)
})
