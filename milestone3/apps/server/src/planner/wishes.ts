import type { Day, Itinerary, Stop, TripView, Warning } from '@waymark/contracts'
import type { Alternative } from './schema.js'
import type { MemberLanguage } from './language.js'
import { localClock, tripDates } from './time.js'

// Settings and wishes the members stated that a plan can be checked against without the model: when the day must be over ("晚上 8 點前結束",
// "back by 8pm") and how many stops a day may have ("每天不超過 6 站", "at most 6 stops a day"). The user study: a plan ran to 21:00 against
// "8 點前結束" and nobody was told. They are read from the trip's pace settings, the members' confirmed preferences and the decided notes of
// the discussion summaries.

export type Wish =
  | { kind: 'end_by'; minutes: number; text: string; who: string | null }
  | { kind: 'max_stops'; count: number; text: string; who: string | null }

const chineseDigits: Record<string, number> = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 }
const number = (text: string) => /^\d+$/.test(text) ? Number(text) : chineseDigits[text] ?? NaN

const endByChinese = /(早上|上午|中午|下午|傍晚|晚上)?\s*(\d{1,2}|十[一二]?|[一二兩三四五六七八九])\s*(?:[:：](\d{2})|點(半)?|点(半)?|時)?\s*(?:以前|之前|前)\s*(?:就|要|得|一定要)?\s*(?:結束|结束|回(?:到)?(?:飯店|饭店|民宿|住處|家|旅館)?|收工|解散|到(?:飯店|民宿|家))/
const endByEnglish = /\b(?:end|back|finish(?:ed)?|done|wrap(?:ped)? up|home|be back)\s+(?:by|before)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|p\.m\.|a\.m\.)?/i
const endByJapanese = /(\d{1,2})\s*時(?:半)?\s*(?:まで|までに)\s*(?:に)?\s*(?:終わ|戻|帰)/
const maxChinese = /(?:每天|一天|每日)\s*(?:最多|不超過|不超过|不要超過|頂多|最多只|最多就)\s*(\d+|[一二兩三四五六七八九十])\s*(?:個|个)?\s*(?:站|景點|景点|地方|點)/
const maxEnglish = /\b(?:at most|no more than|max(?:imum)?(?: of)?)\s+(\d+)\s+(?:stops|places|sights|spots)\s+(?:a|per|each)\s+day/i

/** The end-of-day time and stop limit a text states, if any. */
export function wishesIn(text: string, who: string | null): Wish[] {
  const found: Wish[] = []
  const chinese = endByChinese.exec(text)
  const english = endByEnglish.exec(text)
  const japanese = endByJapanese.exec(text)
  let hour = NaN
  let minute = 0
  let match: RegExpExecArray | null = null
  if (chinese) {
    match = chinese
    hour = number(chinese[2])
    minute = chinese[3] ? Number(chinese[3]) : chinese[4] || chinese[5] ? 30 : 0
    // A day ends in the afternoon or evening: "8 點前結束" means 20:00 unless the words say morning.
    if (hour < 12 && chinese[1] !== '早上' && chinese[1] !== '上午') hour += 12
  } else if (english) {
    match = english
    hour = Number(english[1])
    minute = english[2] ? Number(english[2]) : 0
    if (hour < 12 && !/^a/i.test(english[3] ?? '')) hour += 12
  } else if (japanese) {
    match = japanese
    hour = Number(japanese[1])
    if (hour < 12) hour += 12
  }
  if (match && hour >= 12 && hour <= 24 && minute < 60) found.push({ kind: 'end_by', minutes: hour * 60 + minute, text: match[0].trim(), who })
  const most = maxChinese.exec(text) ?? maxEnglish.exec(text)
  if (most) {
    const count = number(most[1])
    if (count >= 1 && count <= 20) found.push({ kind: 'max_stops', count, text: most[0].trim(), who })
  }
  return found
}

/** Every wish the trip states, the strictest of each kind first. */
export function statedWishes(view: Pick<TripView, 'trip' | 'members' | 'memory'>): Wish[] {
  const name = (id: string) => view.members.find(member => member.id === id)?.name ?? null
  const wishes = [
    ...(view.trip.details?.pace ?? []).flatMap(text => wishesIn(text, null)),
    ...view.memory.preferences.filter(item => item.confirmed).flatMap(item => wishesIn(item.text, name(item.memberId))),
    ...view.memory.summaries.flatMap(summary => summary.notes.filter(note => note.state === 'decided').flatMap(note => wishesIn(note.text, null))),
  ]
  const endBy = wishes.filter((wish): wish is Extract<Wish, { kind: 'end_by' }> => wish.kind === 'end_by').sort((a, b) => a.minutes - b.minutes)[0]
  const most = wishes.filter((wish): wish is Extract<Wish, { kind: 'max_stops' }> => wish.kind === 'max_stops').sort((a, b) => a.count - b.count)[0]
  return [...(endBy ? [endBy] : []), ...(most ? [most] : [])]
}

const stopsOf = (day: Day): Stop[] => [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])]
const clockMinutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))
const clockOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/**
 * Warnings for the days of `preview` that break a stated wish, and a plan B that keeps it. Only days the plan changed are checked, so an old
 * day the members already accepted is not warned about again.
 */
export function unmetWishes(view: Pick<TripView, 'trip' | 'members' | 'memory'>, preview: Itinerary, language: MemberLanguage, base?: Itinerary | null):
  { warnings: Warning[]; alternative: Alternative | null } {
  const wishes = statedWishes(view)
  const warnings: Warning[] = []
  let alternative: Alternative | null = null
  if (!wishes.length) return { warnings, alternative }
  const dates = tripDates(view.trip.firstDate, view.trip.lastDate)
  const text = messages(language)
  for (const day of preview.days) {
    const earlier = base?.days.find(item => item.date === day.date)
    if (earlier && JSON.stringify(earlier) === JSON.stringify(day)) continue
    const stops = stopsOf(day)
    if (!stops.length) continue
    const number = dates.indexOf(day.date) + 1
    for (const wish of wishes) {
      if (wish.kind === 'end_by') {
        const last = Math.max(...stops.map(stop => clockMinutes(localClock(stop.end, view.trip.timezone))))
        // A stop that ends after midnight reads as an early clock; such days are left to the model's own warnings.
        if (last <= wish.minutes) continue
        warnings.push({ code: 'WISH_UNMET', date: day.date, message: text.endBy(number, clockOf(last), wish) })
        alternative ??= text.endByPlan(number, clockOf(wish.minutes))
      } else {
        const longest = day.split ? day.stops.length + Math.max(...day.split.branches.map(branch => branch.stops.length)) : day.stops.length
        if (longest <= wish.count) continue
        warnings.push({ code: 'WISH_UNMET', date: day.date, message: text.tooMany(number, longest, wish) })
        alternative ??= text.tooManyPlan(number, wish.count)
      }
    }
  }
  return { warnings, alternative }
}

function messages(language: MemberLanguage) {
  const chinese = language.code === 'zh-Hant' || language.code === 'zh-Hans'
  const whose = (wish: Wish) => chinese ? (wish.who ? `${wish.who}說的` : '行程設定的') : language.code === 'ja' ? (wish.who ? `${wish.who}さんの` : '旅行の設定の')
    : (wish.who ? `${wish.who}'s` : 'the trip setting')
  if (chinese) return {
    endBy: (day: number, end: string, wish: Wish) => `第 ${day} 天到 ${end} 才結束，沒照${whose(wish)}「${wish.text}」。`,
    tooMany: (day: number, count: number, wish: Wish) => `第 ${day} 天排了 ${count} 站，超過${whose(wish)}「${wish.text}」。`,
    endByPlan: (day: number, end: string): Alternative => ({ label: `第 ${day} 天 ${end} 前結束`,
      instruction: `讓第 ${day} 天在 ${end} 前結束：拿掉或縮短最不重要的地點，其他天不要動。` }),
    tooManyPlan: (day: number, count: number): Alternative => ({ label: `第 ${day} 天最多 ${count} 站`,
      instruction: `第 ${day} 天最多排 ${count} 站：拿掉最不重要的地點，其他天不要動。` }),
  }
  if (language.code === 'ja') return {
    endBy: (day: number, end: string, wish: Wish) => `${day}日目は ${end} まで続き、${whose(wish)}「${wish.text}」に合いません。`,
    tooMany: (day: number, count: number, wish: Wish) => `${day}日目は ${count} か所あり、${whose(wish)}「${wish.text}」を超えています。`,
    endByPlan: (day: number, end: string): Alternative => ({ label: `${day}日目を ${end} までに終える`,
      instruction: `${day}日目を ${end} までに終えてください。いちばん重要でない場所を外すか短くし、ほかの日は変えないでください。` }),
    tooManyPlan: (day: number, count: number): Alternative => ({ label: `${day}日目は ${count} か所まで`,
      instruction: `${day}日目は ${count} か所までにしてください。いちばん重要でない場所を外し、ほかの日は変えないでください。` }),
  }
  return {
    endBy: (day: number, end: string, wish: Wish) => `Day ${day} ends at ${end}, later than ${whose(wish)} "${wish.text}".`,
    tooMany: (day: number, count: number, wish: Wish) => `Day ${day} has ${count} stops, more than ${whose(wish)} "${wish.text}".`,
    endByPlan: (day: number, end: string): Alternative => ({ label: `End Day ${day} by ${end}`,
      instruction: `Make Day ${day} end by ${end}: drop or shorten the least important stops and leave the other days as they are.` }),
    tooManyPlan: (day: number, count: number): Alternative => ({ label: `At most ${count} stops on Day ${day}`,
      instruction: `Keep Day ${day} to at most ${count} stops: drop the least important ones and leave the other days as they are.` }),
  }
}
