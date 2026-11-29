import type { Member } from '@waymark/contracts'
import { TripError } from '../review/service.js'

export const discordApi = 'https://discord.com/api/v10'
export const discordAuthorizeUrl = 'https://discord.com/oauth2/authorize'

export class DiscordLoginError extends Error {}

type Fetch = typeof fetch

async function json(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok || !body || typeof body !== 'object') throw new DiscordLoginError('Discord answered ' + response.status + '.')
  return body as Record<string, unknown>
}

// Exchanges an authorization code on the server and reads the account. The Discord token is not stored.
export async function discordIdentity(input: {
  fetch: Fetch; clientId: string; clientSecret: string; code: string; redirectUri: string
}): Promise<Member> {
  const signal = AbortSignal.timeout(10_000)
  let token: Record<string, unknown>
  let user: Record<string, unknown>
  try {
    token = await json(await input.fetch(discordApi + '/oauth2/token', {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: input.clientId, client_secret: input.clientSecret, grant_type: 'authorization_code',
        code: input.code, redirect_uri: input.redirectUri,
      }),
    }))
    if (typeof token.access_token !== 'string') throw new DiscordLoginError('Discord sent no access token.')
    user = await json(await input.fetch(discordApi + '/users/@me', {
      signal, headers: { Authorization: 'Bearer ' + token.access_token, Accept: 'application/json' },
    }))
  } catch (error) {
    if (error instanceof DiscordLoginError) throw error
    throw new DiscordLoginError('Discord could not be reached.')
  }
  if (typeof user.id !== 'string' || !/^\d{1,25}$/.test(user.id)) throw new DiscordLoginError('Discord sent no user ID.')
  const name = [user.global_name, user.username].find((item): item is string => typeof item === 'string' && item.trim() !== '')
  return { id: user.id, name: (name ?? 'Discord user ' + user.id).slice(0, 80) }
}

export function authorizeUrl(input: { clientId: string; redirectUri: string; state: string }): string {
  const url = new URL(discordAuthorizeUrl)
  url.search = new URLSearchParams({
    client_id: input.clientId, redirect_uri: input.redirectUri, response_type: 'code', scope: 'identify', state: input.state,
  }).toString()
  return url.href
}

// What the app can ask of Discord about a channel: may this account read it?
export interface ChannelAccess {
  // Null when the account cannot read the channel. The names are the channel's and its server's, when Discord reports them.
  read(userId: string, channelId: string): Promise<{ name?: string; guildName?: string } | null>
}

export const allowAnyChannel: ChannelAccess = { async read() { return {} } }

export const channelCheckUnavailable: ChannelAccess = {
  async read() {
    throw new TripError(503, 'CHANNEL_CHECK_UNAVAILABLE', 'This server cannot verify Discord channel access yet. Set DISCORD_BOT_TOKEN.')
  },
}

const VIEW_CHANNEL = 1n << 10n
const READ_MESSAGE_HISTORY = 1n << 16n
const ADMINISTRATOR = 1n << 3n

type Overwrite = { id: string; type: number; allow: string; deny: string }

// Reads the channel with the bot's token and works out the member's effective permissions the way Discord documents it:
// base role permissions, then the @everyone overwrite, role overwrites and the member overwrite.
export function discordChannelAccess(botToken: string, http: Fetch = fetch): ChannelAccess {
  async function get(path: string): Promise<Record<string, unknown> | unknown[] | null> {
    const response = await http(discordApi + path, {
      headers: { Authorization: 'Bot ' + botToken, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000),
    }).catch(() => { throw new TripError(503, 'CHANNEL_CHECK_UNAVAILABLE', 'Discord could not be reached to check channel access.') })
    if (response.status === 404 || response.status === 403) return null
    if (!response.ok) throw new TripError(503, 'CHANNEL_CHECK_UNAVAILABLE', 'Discord could not check channel access.')
    return await response.json() as Record<string, unknown> | unknown[]
  }
  return {
    async read(userId, channelId) {
      if (!/^\d{1,25}$/.test(userId) || !/^\d{1,25}$/.test(channelId)) return null
      const channel = await get('/channels/' + channelId) as { guild_id?: string; name?: string; permission_overwrites?: Overwrite[] } | null
      if (!channel?.guild_id) return null
      const guildId = channel.guild_id
      const [guild, member, roles] = await Promise.all([
        get('/guilds/' + guildId), get('/guilds/' + guildId + '/members/' + userId), get('/guilds/' + guildId + '/roles'),
      ]) as [{ owner_id?: string; name?: string } | null, { roles?: string[] } | null, { id: string; permissions: string }[] | null]
      if (!guild || !member || !roles) return null
      const found = { name: channel.name, ...(typeof guild.name === 'string' && { guildName: guild.name }) }
      if (guild.owner_id === userId) return found
      const owned = new Set([guildId, ...(member.roles ?? [])])
      let permissions = roles.filter(role => owned.has(role.id)).reduce((all, role) => all | BigInt(role.permissions), 0n)
      if (permissions & ADMINISTRATOR) return found
      const overwrites = channel.permission_overwrites ?? []
      const apply = (list: Overwrite[]) => {
        permissions &= ~list.reduce((all, item) => all | BigInt(item.deny), 0n)
        permissions |= list.reduce((all, item) => all | BigInt(item.allow), 0n)
      }
      apply(overwrites.filter(item => item.type === 0 && item.id === guildId))
      apply(overwrites.filter(item => item.type === 0 && item.id !== guildId && owned.has(item.id)))
      apply(overwrites.filter(item => item.type === 1 && item.id === userId))
      const needed = VIEW_CHANNEL | READ_MESSAGE_HISTORY
      return (permissions & needed) === needed ? found : null
    },
  }
}
