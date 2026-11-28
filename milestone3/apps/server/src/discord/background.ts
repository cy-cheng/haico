import type { DiscordConnection } from './wire.js'

export type BackgroundOptions = {
  // One try at logging in and wiring the bot. A throw schedules the next try.
  connect: () => Promise<DiscordConnection>
  // Called once, as soon as a connection exists. This is where the server starts saying discordBot: true.
  onConnected: (connection: DiscordConnection) => void
  log?: (message: string, error?: unknown) => void
  // The wait before try n + 1 is min(maxDelayMs, initialDelayMs * 2^(n - 1)). Defaults: 2 s doubling up to 5 minutes.
  initialDelayMs?: number
  maxDelayMs?: number
  // Stop trying after this many failed attempts. Unlimited by default: a Discord outage ends by itself.
  maxAttempts?: number
  // For tests: replaces the real wait. It must settle early when `signal` aborts.
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

export type BackgroundConnection = {
  // The connection once there is one.
  connection(): DiscordConnection | undefined
  // Resolves when the bot is connected, or gives up (`maxAttempts`, or `stop`).
  settled: Promise<void>
  // Stops retrying and closes the connection, also one that finishes connecting while this runs. Safe to call twice.
  stop(): Promise<void>
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  const timer = setTimeout(done, ms)
  function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
  signal.addEventListener('abort', done, { once: true })
  timer.unref()
})

export function retryDelay(attempt: number, initialMs: number, maxMs: number): number {
  return Math.min(maxMs, initialMs * 2 ** Math.min(attempt - 1, 30))
}

// Connects the Discord bot without holding the server back. A failure at start (bad token, Discord down, a network blip) is
// logged and tried again with a growing, capped delay, while the API and the job worker keep running.
export function connectInBackground(options: BackgroundOptions): BackgroundConnection {
  const log = options.log ?? ((message, error) => console.error(message, error ?? ''))
  const initial = options.initialDelayMs ?? 2000
  const max = options.maxDelayMs ?? 5 * 60 * 1000
  const sleep = options.sleep ?? wait
  const stopped = new AbortController()
  let connected: DiscordConnection | undefined
  let closing: Promise<void> | undefined

  const settled = (async () => {
    for (let attempt = 1; !stopped.signal.aborted; attempt++) {
      try {
        const connection = await options.connect()
        if (stopped.signal.aborted) {
          await connection.close().catch(error => log('Waymark could not close the Discord bot.', error))
          return
        }
        connected = connection
        options.onConnected(connection)
        return
      } catch (error) {
        if (options.maxAttempts !== undefined && attempt >= options.maxAttempts) {
          log(`The Discord bot could not connect after ${attempt} attempts. It stays off.`, error)
          return
        }
        const delay = retryDelay(attempt, initial, max)
        log(`The Discord bot could not connect (attempt ${attempt}). Trying again in ${Math.round(delay / 1000)} s.`, error)
        await sleep(delay, stopped.signal)
      }
    }
  })()

  return {
    connection: () => connected,
    settled,
    stop() {
      closing ??= (async () => {
        stopped.abort()
        // A login that hangs must not hold the shutdown. If it finishes later, the aborted signal closes it then.
        await Promise.race([settled, wait(10_000, new AbortController().signal)])
        await connected?.close()
      })()
      return closing
    },
  }
}
