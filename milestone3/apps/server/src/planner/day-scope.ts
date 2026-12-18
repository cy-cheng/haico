import type { PlanContext, TripView } from '@waymark/contracts'
import { tripDates } from './time.js'

// The one trip day a member's words name, so a request such as "plan Day 1" or "排第二天" changes only that day.
// The app sends a day when it knows one; Discord and typed requests often do not, and without it the planner used to fill every day.

const englishOrdinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']
const chineseDigits: Record<string, number> = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }

function chineseNumber(text: string): number | undefined {
  if (/^\d{1,2}$/.test(text)) return Number(text)
  if (text === '十') return 10
  if (text.length === 1) return chineseDigits[text]
  // 十一 … 十九, 二十 … 九十九 are far beyond any trip, but 十一 to 十四 are possible.
  const [tens, ones] = text.split('十')
  if (text.includes('十')) return (tens ? chineseDigits[tens] ?? NaN : 1) * 10 + (ones ? chineseDigits[ones] ?? NaN : 0)
  return undefined
}

// Words that ask about the whole trip or several days: "all days", "整趟", "每天", "三天", "3 days". With them nothing is scoped.
const wholeTrip = /\b(all|every|each|whole|entire)\s+(the\s+)?(days?|trip)\b|\b\d+\s*days\b|整趟|全部的?(天|行程)|每一?天|(?<![第後一\d])(?:[2-9]|[1-9][0-9]|[二兩三四五六七八九十]+)\s*天(?!後|前)|幾天/i

/** The one trip date the text names, or undefined when it names none, several, or the whole trip. */
export function dayFromText(text: string, dates: readonly string[]): string | undefined {
  const found = daysNamed(text, dates)
  return found !== 'all' && found.size === 1 ? [...found][0] : undefined
}

// A day named to be left alone ("不要動第二天", "第二天先不要排", "don't touch day 2", "leave day 2 as it is") is not the day asked for.
const dayWords = String.raw`(?:第\s*(?:[0-9]{1,2}|[一二三四五六七八九十]{1,3})\s*[天日]|最後一[天日]|\bday\s*\d{1,2}\b|\b(?:first|second|third|fourth|fifth|last|final)\s+day\b)`
const leftAlone = new RegExp([
  String.raw`(?:不要|不用|別|先不|不必|勿|不會)\s*(?:再)?\s*(?:動|改|排|碰|管|變)?(?:到)?\s*` + dayWords,
  // Only words that leave the whole day alone: "第一天不要排太滿" is still about Day 1.
  dayWords + String.raw`\s*(?:先|就|都|還是)?\s*(?:(?:不要|不用|別|先不|不必)\s*(?:動|改|排|碰)(?![^，。,.;；\s]*?(?:太|得|那麼|這麼))|先不排|維持(?:原樣|不變|原本)?|保持(?:原樣|不變|原本)|照舊|不變|不動)`,
  String.raw`\b(?:don'?t|do not|never|without)\s+(?:touch|change|plan|move|edit)(?:ing)?\s+(?:the\s+)?` + dayWords,
  String.raw`\b(?:leave|keep)\s+(?:the\s+)?` + dayWords + String.raw`\s+(?:alone|as it is|as is|unchanged)`,
].join('|'), 'gi')

function daysNamed(text: string, dates: readonly string[]): Set<string> | 'all' {
  text = text.replace(leftAlone, ' ')
  if (wholeTrip.test(text)) return 'all'
  const found = new Set<string>()
  const add = (index: number | undefined) => {
    const date = index === undefined || Number.isNaN(index) ? undefined : dates[index - 1]
    if (date) found.add(date)
  }
  for (const match of text.matchAll(/\bday\s*(\d{1,2})\b/gi)) add(Number(match[1]))
  for (const match of text.matchAll(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|final)\s+day\b/gi)) {
    const word = match[1].toLowerCase()
    if (word === 'last' || word === 'final') add(dates.length)
    else add(englishOrdinals.indexOf(word) + 1)
  }
  for (const match of text.matchAll(/第\s*([0-9]{1,2}|[一二三四五六七八九十]{1,3})\s*[天日]/g)) add(chineseNumber(match[1]))
  if (/最後一[天日]|最後那天|末日/.test(text)) add(dates.length)
  if (/首日/.test(text)) add(1)
  for (const match of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const date = `${match[1]}-${match[2]}-${match[3]}`
    if (dates.includes(date)) found.add(date)
  }
  return found
}

/** The scope a request without one gets from its own words: the day they name, if exactly one. */
export function inferContext(texts: readonly (string | null | undefined)[], dates: readonly string[]): PlanContext | undefined {
  const scope = scopeOf(texts, dates)
  return scope && scope !== 'all' ? scope : undefined
}

/** What the words ask for: one day, the whole trip ('all'), or nothing either way (undefined). */
export function scopeOf(texts: readonly (string | null | undefined)[], dates: readonly string[]): PlanContext | 'all' | undefined {
  if (dates.length < 2) return undefined
  const named = new Set<string>()
  for (const text of texts) {
    if (!text) continue
    const found = daysNamed(text, dates)
    if (found === 'all') return 'all'
    for (const date of found) named.add(date)
  }
  return named.size === 1 ? { date: [...named][0] } : named.size > 1 ? 'all' : undefined
}

// A member asking to plan: a planning word, then what to plan within a few characters ("幫我們排第一天", "先規劃第二天", "plan day 2",
// "plan the whole trip"). Only the words right after the verb count, so "第一天從台北開過去，我想排蘭陽博物館" asks for nothing.
const planAsk = /(?:排|規劃|安排|plan|schedule)\s*(?:一下|好|個|the|for|out)?\s*([^，。！？!?,.\n]{0,14})/gi

/**
 * The scope the group asked for in its own messages, when a draft came without words (a button such as Generate plan). The newest
 * message that asks to plan decides: one day, or the whole trip. `texts` are the members' messages, newest first.
 */
export function scopeAskedInChat(texts: readonly string[], dates: readonly string[]): PlanContext | undefined {
  if (dates.length < 2) return undefined
  for (const text of texts) {
    for (const match of text.matchAll(planAsk)) {
      const found = daysNamed(match[1], dates)
      if (found === 'all') return undefined
      if (found.size === 1) return { date: [...found][0] }
      if (found.size > 1) return undefined
    }
  }
  return undefined
}

/**
 * The day a plan request is about when it did not say: the day its own words name, else, for a draft without words (Generate plan),
 * the day the group last asked to plan in the chat. The planner, the Discord progress card and the app's progress lines all use this.
 */
export function requestScope(view: Pick<TripView, 'trip' | 'members' | 'memory'>, request: { kind: string; instruction?: string; context?: PlanContext },
  requestSourceId?: string | null): PlanContext | undefined {
  if (request.context) return request.context
  const dates = tripDates(view.trip.firstDate, view.trip.lastDate)
  const words = requestSourceId ? view.memory.sources.find(source => source.id === requestSourceId)?.text : undefined
  const own = scopeOf([request.instruction, words], dates)
  if (own === 'all') return undefined
  if (own || request.kind !== 'draft' || request.instruction?.trim()) return own
  const members = new Set(view.members.map(member => member.id))
  const chat = view.memory.sources.filter(source => source.origin === 'discord' && source.id !== requestSourceId && members.has(source.authorId) && !!source.text)
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40).map(source => source.text!)
  return scopeAskedInChat(chat, dates)
}
