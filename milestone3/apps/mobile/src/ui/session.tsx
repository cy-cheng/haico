import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { createApiClient, serverOrigin, type Destination, type WaymarkClient } from '../platform/api'
import { Button, Copy, ErrorText, Input, Meta, Page, Panel, Title, common } from './primitives'

export function ConnectPreview({ onConnect, onClose, address: initialAddress }: {
  onConnect(client: WaymarkClient, origin: string): void; onClose(): void; address: string;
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
    <Button label="Back to preview" icon="chevronLeft" onPress={onClose} kind="quiet" style={{ alignSelf: 'flex-start' }} />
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

/** Shown when there is no session and the app knows a server: before a trip link opens, and after a session ends. */
export function SignIn({ origin, notice, destination, busy, onSignIn, onDemo, onTestSession }: {
  origin: string
  /** Why the person is here: an expired session, a refused or closed sign-in, a failed exchange. */ notice?: string
  /** What they were trying to open. */ destination?: Destination | null
  busy: boolean
  onSignIn(): void
  onDemo(): void
  onTestSession?(): void
}) {
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    let live = true
    createApiClient(origin, { accessToken: () => null }).capabilities()
      .then((capabilities) => { if (live) setUnavailable(!capabilities.discordLogin) }, () => undefined)
    return () => { live = false }
  }, [origin])
  const trip = destination && 'tripId' in destination ? destination : null
  const target = trip?.proposalId ? 'this proposal' : trip ? 'this trip' : destination ? 'the new trip form' : 'your trips'
  return <Page>
    <Title>Sign in to Waymark</Title>
    <Copy muted>Sign in with Discord to open {target}.{trip?.join ? ' You will join it once you are signed in.' : ''}</Copy>
    <Panel>
      {!!notice && <ErrorText message={notice} />}
      {unavailable && <ErrorText message="Discord sign-in is not set up on this server yet." />}
      <Button label={busy ? 'Waiting for Discord…' : 'Sign in with Discord'} kind="primary" onPress={onSignIn} disabled={busy || unavailable} />
      <Meta>{origin}</Meta>
    </Panel>
    <View style={common.row}>
      <Button label="Try the offline demo" kind="quiet" onPress={onDemo} disabled={busy} />
      {onTestSession && <Button label="Connect to test server" kind="quiet" onPress={onTestSession} disabled={busy} />}
    </View>
  </Page>
}
