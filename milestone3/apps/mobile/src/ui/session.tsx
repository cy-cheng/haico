import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { createApiClient, serverOrigin, type Destination, type WaymarkClient } from '../platform/api'
import { Button, Copy, ErrorText, Input, Meta, Page, Panel, Title, common } from './primitives'

export function ConnectPreview({ onConnect, onClose, address: initialAddress, backLabel = 'Back to preview' }: {
  onConnect(client: WaymarkClient, origin: string): void; onClose(): void; address: string
  /** Where "back" goes: "Back to preview" from the offline demo, "Back to sign in" from the sign-in page. */ backLabel?: string
}) {
  const [address, setAddress] = useState(initialAddress)
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function connect() {
    setError('')
    setBusy(true)
    try {
      const origin = serverOrigin(address)
      const sessionToken = token.trim()
      const client = createApiClient(origin, { accessToken: () => sessionToken })
      await client.me()
      setToken('')
      onConnect(client, origin)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect.')
    } finally {
      setBusy(false)
    }
  }

  return <Page>
    <Button label={backLabel} icon="chevronLeft" onPress={onClose} kind="quiet" style={{ alignSelf: 'flex-start' }} />
    <Title>Connect to a test server</Title>
    <Copy muted>Use a session issued by your Waymark test server. The token stays in memory for this connection and is not saved on the device.</Copy>
    <Panel>
      <Meta>Server address</Meta>
      <Input accessibilityLabel="Server address" value={address} onChangeText={setAddress} autoCapitalize="none" autoCorrect={false}
        keyboardType="url" placeholder="http://127.0.0.1:3000" />
      <Meta>Test session token</Meta>
      <Input accessibilityLabel="Test session token" value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false}
        secureTextEntry placeholder="Paste your test session token" />
      {!!error && <ErrorText message={error} />}
      <View style={common.row}>
        <Button label={busy ? 'Connecting…' : 'Connect'} onPress={() => void connect()} kind="primary"
          disabled={busy || !address.trim() || !token.trim()} />
      </View>
    </Panel>
  </Page>
}

/** Shown when there is no session and the app knows a server: before a trip link opens, and after sign-out or a session that ended. */
export function SignIn({ origin, notice, destination, busy, busyLabel, onSignIn, onDemo, onTestSession }: {
  origin: string
  /** Why the person is here: an expired session, a refused or closed sign-in, a failed exchange. */ notice?: string
  /** What they were trying to open. */ destination?: Destination | null
  busy: boolean
  /** The button's text while `busy` (default: waiting for Discord). */ busyLabel?: string
  onSignIn(): void
  onDemo(): void
  onTestSession?(): void
}) {
  // Whether the server can sign people in: asked once, so a server without Discord login says so before the person taps.
  const [server, setServer] = useState<'checking' | 'ready' | 'no-login' | 'unreachable'>('checking')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setServer('checking')
    createApiClient(origin, { accessToken: () => null }).capabilities()
      .then((capabilities) => { if (live) setServer(capabilities.discordLogin ? 'ready' : 'no-login') }, () => { if (live) setServer('unreachable') })
    return () => { live = false }
  }, [origin, attempt])
  const trip = destination && 'tripId' in destination ? destination : null
  const target = trip?.proposalId ? 'this proposal' : trip ? 'this trip' : destination ? 'the new trip form' : 'your trips'
  return <Page>
    <Title>Sign in to Waymark</Title>
    <Copy muted>Sign in with Discord to open {target}.{trip?.join ? ' You will join it once you are signed in.' : ''}</Copy>
    <Panel>
      {!!notice && <ErrorText message={notice} />}
      {server === 'no-login' && <ErrorText message="Discord sign-in is not set up on this server yet." />}
      {server === 'unreachable' && <>
        <ErrorText message="Could not reach the trip server. Check your connection, then try again." />
        <Button label="Try again" kind="quiet" onPress={() => setAttempt((value) => value + 1)} style={{ alignSelf: 'flex-start' }} />
      </>}
      <Button label={busy ? busyLabel ?? 'Waiting for Discord…' : 'Sign in with Discord'} kind="primary" onPress={onSignIn} disabled={busy || server === 'no-login'} />
      {server === 'checking' && <Meta>Checking the server…</Meta>}
      <Meta>{origin}</Meta>
    </Panel>
    <View style={common.row}>
      <Button label="Try the offline demo" kind="quiet" onPress={onDemo} disabled={busy} />
      {onTestSession && <Button label="Connect to test server" kind="quiet" onPress={onTestSession} disabled={busy} />}
    </View>
    <Meta>The offline demo shows a sample trip. It does not use your Discord account and saves nothing.</Meta>
  </Page>
}
