import type { PlanContext } from '@waymark/contracts'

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

function daysNamed(text: string, dates: readonly string[]): Set<string> | 'all' {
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
  if (dates.length < 2) return undefined
  const named = new Set<string>()
  for (const text of texts) {
    if (!text) continue
    const found = daysNamed(text, dates)
    if (found === 'all') return undefined
    for (const date of found) named.add(date)
  }
  return named.size === 1 ? { date: [...named][0] } : undefined
}
