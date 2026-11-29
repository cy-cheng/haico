import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readAuthCallback } from './auth'
import { inviteLink, readDestination, readLink } from './destination'

test('an app link opens the same trip and proposal as its corresponding web link', () => {
  const result = { tripId: 'taipei', proposalId: 'p7' }
  assert.deepEqual(readDestination('waymark://trips/taipei/proposals/p7'), result)
  assert.deepEqual(readDestination('https://waymark.example/trips/taipei/proposals/p7', 'https://waymark.example'), result)
  assert.deepEqual(readDestination('waymark://trips/taipei?join=1'), { tripId: 'taipei', join: true })
})

test('opening a trip link cannot change the server, credentials or authority', () => {
  for (const link of [
    'https://elsewhere.example/trips/taipei', 'waymark://auth/callback?code=one',
    'waymark://trips/taipei?token=some-token', 'waymark://trips/taipei/proposals/%2Fother',
    'waymark://trips/taipei/proposals/%', 'waymark://trips:777/taipei', 'waymark://user@trips/taipei',
  ]) assert.equal(readDestination(link, 'https://waymark.example'), null)
})

test('the sign-in callback is read as a callback, never as a trip to open', () => {
  const state = 'a'.repeat(32)
  assert.deepEqual(readLink(`waymark://auth/callback?state=${state}&code=one-time`), { kind: 'auth', callback: { state, code: 'one-time' } })
  assert.deepEqual(readLink(`waymark://auth/callback?state=${state}&error=access_denied`), { kind: 'auth', callback: { state, error: 'access_denied' } })
  assert.equal(readDestination(`waymark://auth/callback?state=${state}&code=one-time`), null)
  assert.deepEqual(readLink('waymark://trips/taipei/proposals/p7?join=1'), { kind: 'destination', destination: { tripId: 'taipei', proposalId: 'p7', join: true } })
  assert.equal(readLink('waymark://settings'), null)
  assert.equal(readLink(null), null)
})

test('a callback with the wrong shape, host or extra fields is not accepted', () => {
  const state = 'b'.repeat(32)
  for (const link of [
    'waymark://auth/callback', `waymark://auth/callback?state=short&code=x`, `waymark://auth/callback?state=${state}`,
    `waymark://auth/callback?state=${state}&code=x&error=access_denied`, `waymark://auth/callback?state=${state}&error=server_error`,
    `waymark://auth/callback?state=${state}&code=x&redirect=https://evil.example`, `waymark://auth/callback?state=${state}&code=x&code=y`,
    `waymark://auth/other?state=${state}&code=x`, `waymark://evil/callback?state=${state}&code=x`, `waymark://auth:9/callback?state=${state}&code=x`,
    `waymark://user@auth/callback?state=${state}&code=x`, `waymark://auth/callback?state=${state}&code=x#frag`,
    `https://waymark.example/auth/callback?state=${state}&code=x`, `waymark://auth/callback?state=${state}&code=${'c'.repeat(201)}`,
  ]) assert.equal(readAuthCallback(link), null, link)
})

test('https trip links open only on an origin the app trusts, whichever of several that is', () => {
  const trusted = [null, 'https://waymark.example', undefined, 'not a url']
  assert.deepEqual(readDestination('https://waymark.example/trips/taipei?join=1', trusted), { tripId: 'taipei', join: true })
  assert.deepEqual(readDestination('https://waymark.example/trips/taipei/proposals/p7/', trusted), { tripId: 'taipei', proposalId: 'p7' })
  assert.equal(readDestination('https://waymark.example.evil.test/trips/taipei', trusted), null)
  assert.equal(readDestination('https://waymark.example/trips/taipei', []), null)
  assert.equal(readDestination('https://waymark.example/trips/taipei'), null)
})

test('the create-trip link opens the form for a channel, from the app link and from the trusted https page', () => {
  const full = { newTrip: { guildId: '600000000000000001', channelId: '700000000000000002' } }
  assert.deepEqual(readDestination('waymark://trips/new?guild=600000000000000001&channel=700000000000000002'), full)
  assert.deepEqual(readDestination('waymark://trips/new?channel=700000000000000002&guild=600000000000000001'), full)
  assert.deepEqual(readDestination('waymark://trips/new?channel=c-1'), { newTrip: { channelId: 'c-1' } })
  assert.deepEqual(readDestination('https://waymark.example/trips/new?guild=600000000000000001&channel=700000000000000002', 'https://waymark.example'), full)
  assert.deepEqual(readLink('waymark://trips/new?channel=c-1'), { kind: 'destination', destination: { newTrip: { channelId: 'c-1' } } })
  assert.equal(readDestination('https://waymark.example/trips/new?channel=c-1'), null)
  assert.equal(readDestination('https://elsewhere.example/trips/new?channel=c-1', 'https://waymark.example'), null)
})

test('a create-trip link needs a clean channel, and "new" is never read as a trip', () => {
  for (const link of [
    'waymark://trips/new', 'waymark://trips/new?guild=1', 'waymark://trips/new?channel=', 'waymark://trips/new?channel=a%20b',
    'waymark://trips/new?channel=1&channel=2', 'waymark://trips/new?channel=1&join=1', 'waymark://trips/new?channel=1&token=x',
    `waymark://trips/new?channel=${'x'.repeat(65)}`, 'waymark://trips/new?guild=a%2Fb&channel=1', 'waymark://trips/new?channel=1#frag',
    'waymark://trips/new/proposals/p1', 'waymark://trips/new/proposals/p1?join=1', 'waymark://trips/taipei/proposals/new',
    'waymark://user@trips/new?channel=1', 'waymark://trips:9/new?channel=1',
  ]) assert.equal(readDestination(link, 'https://waymark.example'), null, link)
  // The real trip links are unchanged, including a trip whose ID only starts with "new".
  assert.deepEqual(readDestination('waymark://trips/newark'), { tripId: 'newark' })
})

const token = 'AbCdEf0123456789_-xyz1'

test('an invite link carries its token through every form of the join link', () => {
  const joined = { tripId: 'taipei', join: true, invite: token }
  assert.deepEqual(readDestination(`waymark://trips/taipei?join=1&invite=${token}`), joined)
  assert.deepEqual(readDestination(`https://waymark.example/trips/taipei?join=1&invite=${token}`, 'https://waymark.example'), joined)
  // The server's "continue in your browser" link adds web=1, in any position.
  assert.deepEqual(readDestination(`https://waymark.example/trips/taipei?join=1&invite=${token}&web=1`, 'https://waymark.example'), joined)
  assert.deepEqual(readDestination(`https://waymark.example/trips/taipei?web=1&invite=${token}&join=1`, 'https://waymark.example'), joined)
  assert.deepEqual(readDestination(`waymark://trips/taipei/proposals/p7?join=1&invite=${token}`), { ...joined, proposalId: 'p7' })
})

test('a join link without a token still joins (the server answers INVITE_INVALID); a token of the wrong shape is dropped', () => {
  assert.deepEqual(readDestination('waymark://trips/taipei?join=1'), { tripId: 'taipei', join: true })
  assert.deepEqual(readDestination('waymark://trips/taipei?join=1&web=1'), { tripId: 'taipei', join: true })
  for (const bad of ['short', 'a'.repeat(65), 'has space-and-more-chars', 'semi;colon;semi;colon', '']) {
    assert.deepEqual(readDestination(`waymark://trips/taipei?join=1&invite=${encodeURIComponent(bad)}`), { tripId: 'taipei', join: true }, bad)
  }
  assert.deepEqual(readDestination(`waymark://trips/taipei?join=1&invite=${'a'.repeat(16)}`), { tripId: 'taipei', join: true, invite: 'a'.repeat(16) })
  assert.deepEqual(readDestination(`waymark://trips/taipei?join=1&invite=${'a'.repeat(64)}`), { tripId: 'taipei', join: true, invite: 'a'.repeat(64) })
})

test('a token without join, a repeated field or any other field makes the link invalid', () => {
  for (const query of [`invite=${token}`, `join=1&invite=${token}&invite=${token}`, `join=1&join=1`, `join=1&invite=${token}&token=x`, `join=2&invite=${token}`, `join=1&web=0`, `join=1&invite=${token}&guild=1`]) {
    assert.equal(readDestination(`waymark://trips/taipei?${query}`), null, query)
  }
  assert.equal(readDestination(`https://elsewhere.example/trips/taipei?join=1&invite=${token}`, 'https://waymark.example'), null)
})

test('the pending link kept across a sign-in keeps its token when it is read again', () => {
  const link = `https://waymark.example/trips/taipei?join=1&invite=${token}&web=1`
  assert.deepEqual(readLink(link, 'https://waymark.example'), { kind: 'destination', destination: { tripId: 'taipei', join: true, invite: token } })
})

test('an invite link is built from the trip token, and from nothing else', () => {
  assert.equal(inviteLink('https://waymark.example', 'taipei', token), `https://waymark.example/trips/taipei?join=1&invite=${token}`)
  assert.equal(inviteLink('https://waymark.example/', 'a/b', token), `https://waymark.example/trips/a%2Fb?join=1&invite=${token}`)
  assert.equal(inviteLink('https://waymark.example', 'taipei', undefined), null)
  assert.equal(inviteLink('https://waymark.example', 'taipei', 'short'), null)
  // What is built is read back as the same destination.
  assert.deepEqual(readDestination(inviteLink('https://waymark.example', 'taipei', token), 'https://waymark.example'), { tripId: 'taipei', join: true, invite: token })
})
