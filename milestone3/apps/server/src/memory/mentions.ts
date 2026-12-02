// Discord writes a mention as markup (`<@123>`, `<@!123>`, `<@&123>` for a role). In text a member reads it should be the person's name,
// or nothing: markup (and the bot's own mention at the start of a request) means nothing to them.
export function readableMentions(text: string, members: readonly { id: string; name: string }[]): string {
  return text
    .replace(/<@!?(\d+)>/g, (_markup, id: string) => {
      const name = members.find(member => member.id === id)?.name
      return name ? '@' + name : ' '
    })
    .replace(/<@&\d+>/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^[ \t]+|[ \t]+$/gm, '')
    .trim()
}
