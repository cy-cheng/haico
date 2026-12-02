import { MessageFlags, type ButtonInteraction, type Client, type ModalSubmitInteraction } from 'discord.js'
import type { Id } from '@waymark/contracts'
import { TripError } from '../review/service.js'
import { buildErrorNote, buildNote, type CardModal } from './cards.js'
import type { CardInteraction, CardTransport } from './ports.js'
import type { ReviewMessageAddress } from './review-adapter.js'
import type { ReviewMessage } from './review-cards.js'

// The Discord transport: the cards' ports on top of discord.js. It owns every Discord API call. The adapters see only
// ReviewMessage objects and authenticated events.

export type MemberResolver = (discordUserId: string, channelId: string) => Id | null | Promise<Id | null>

type Raw = ButtonInteraction | ModalSubmitInteraction
// `update`: acknowledged with deferUpdate. `reply`: a private "thinking" message that the first private reply replaces.
type Live = { raw: Raw; deferred: 'update' | 'reply' | null; answered: boolean }

// Clicks that open a dialog must be answered with it, so they are not deferred first.
const opensDialog = /^wm:(clarify:add|generate:edit):/

function payload(message: ReviewMessage) {
  // Discord.js calls it allowedMentions. Cards never ping anyone.
  return { content: message.content, embeds: message.embeds, components: message.components, allowedMentions: { parse: [] as never[] } }
}

export function createDiscordTransport(client: Pick<Client, 'channels'>) {
  const live = new Map<Id, Live>()

  async function channelOf(channelId: Id) {
    const channel = await client.channels.fetch(channelId)
    if (!channel?.isTextBased() || !channel.isSendable()) throw new Error(`Channel ${channelId} cannot receive Waymark cards.`)
    return channel
  }

  function state(interaction: Pick<CardInteraction, 'id'>): Live {
    const found = live.get(interaction.id)
    if (!found) throw new Error('This interaction is no longer open.')
    return found
  }

  const transport: CardTransport = {
    async editMessage(address, message) {
      const channel = await channelOf(address.channelId)
      await channel.messages.edit(address.messageId, payload(message))
    },
    async postMessage(channelId, message) {
      const sent = await (await channelOf(channelId)).send(payload(message))
      return { channelId: sent.channelId, messageId: sent.id }
    },
    async replyPrivately(interaction, message): Promise<ReviewMessageAddress> {
      const current = state(interaction)
      const body = payload(message)
      let sent
      if (current.deferred === 'reply' && !current.answered) sent = await current.raw.editReply(body)
      else if (current.deferred || current.answered) sent = await current.raw.followUp({ ...body, flags: MessageFlags.Ephemeral })
      else {
        await current.raw.reply({ ...body, flags: MessageFlags.Ephemeral })
        sent = await current.raw.fetchReply()
      }
      current.answered = true
      return { channelId: sent.channelId, messageId: sent.id }
    },
    async updateReply(interaction, message) {
      const current = state(interaction)
      // Edits the private message the clicked button belongs to.
      if (current.deferred) await current.raw.editReply(payload(message))
      else if (current.raw.isButton()) await current.raw.update(payload(message))
      else await current.raw.reply({ ...payload(message), flags: MessageFlags.Ephemeral })
      current.answered = true
    },
    async openModal(interaction, modal: CardModal) {
      const current = state(interaction)
      if (!current.raw.isButton() || current.deferred || current.answered) throw new Error('A dialog can only answer a fresh button click.')
      await current.raw.showModal(modal as never)
      current.answered = true
    },
  }

  // Runs `route` for one interaction. The click is acknowledged straight away (Discord allows three seconds), then the
  // adapters work and answer through the transport. Anything left unanswered is closed quietly afterwards.
  async function dispatch(raw: Raw, route: (event: CardInteraction) => Promise<void>, memberFor: MemberResolver): Promise<void> {
    const channelId = raw.channelId
    const messageId = raw.isButton() ? raw.message.id : raw.isFromMessage() ? raw.message.id : null
    if (!channelId || !messageId || !raw.customId.startsWith('wm:')) return
    const current: Live = { raw, deferred: null, answered: false }
    live.set(raw.id, current)
    const event: CardInteraction = {
      id: raw.id, channelId, messageId, memberId: '', customId: raw.customId, ...(raw.guildId ? { guildId: raw.guildId } : {}),
      ...(raw.isModalSubmit() ? { fields: Object.fromEntries([...raw.fields.fields.entries()]
        .map(([key, field]) => [key, 'value' in field ? String(field.value) : ''])) } : {}),
    }
    try {
      if (!raw.isButton() || !opensDialog.test(raw.customId)) {
        if (raw.isModalSubmit()) await raw.deferReply({ flags: MessageFlags.Ephemeral })
        else await raw.deferUpdate()
        current.deferred = raw.isModalSubmit() ? 'reply' : 'update'
      }
      const memberId = await memberFor(raw.user.id, channelId)
      if (!memberId) {
        await transport.replyPrivately(event, buildNote('Not a Waymark member', 'Ask a trip organizer for the invite link, open it in the app to join, then try again.'))
        return
      }
      event.memberId = memberId
      await route(event)
    } catch (error) {
      try {
        await transport.replyPrivately(event, buildErrorNote(error))
      } catch {
        // The interaction expired; there is nobody left to tell.
      }
      // A refusal the member was just told about privately (stale card, no access, already decided) is expected, not a fault to log.
      if (error instanceof TripError && error.status < 500) return
      throw error
    } finally {
      try {
        if (current.deferred === 'reply' && !current.answered) await raw.deleteReply()
        else if (!current.deferred && !current.answered && raw.isButton()) await raw.deferUpdate()
      } catch {
        // Already answered or expired.
      }
      live.delete(raw.id)
    }
  }

  return { transport, dispatch }
}
