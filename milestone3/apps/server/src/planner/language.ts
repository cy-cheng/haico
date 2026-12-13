// The language the members write in, decided by counting letters instead of asking the model to guess it.
// Pure and deterministic: the same texts always give the same answer. Used to tell the planner which language to write in
// (prompt.ts) and to refuse member-facing text in another one (validate.ts).

export type MemberLanguage = { code: 'en' | 'zh-Hant' | 'zh-Hans' | 'ja'; name: string }

export const english: MemberLanguage = { code: 'en', name: 'English' }
export const traditionalChinese: MemberLanguage = { code: 'zh-Hant', name: 'Traditional Chinese' }
export const simplifiedChinese: MemberLanguage = { code: 'zh-Hans', name: 'Simplified Chinese' }
export const japanese: MemberLanguage = { code: 'ja', name: 'Japanese' }

// Characters whose traditional and simplified forms differ. A text that uses more of one set than the other is written in that script.
const traditionalForms = new Set([...'們這個來說時會對還學為後點開麼樣嗎裡應該過與從當讓邊間車館門東覽場廳們飯麵鐘興務歡謝論問題變達導請預訂處機藝點間線'])
const simplifiedForms = new Set([...'们这个来说时会对还学为后点开么样吗里应该过与从当让边间车馆门东览场厅饭面钟兴务欢谢论问题变达导请预订处机艺线'])
// Where Traditional is the default when the text itself does not tell.
const traditionalZones = new Set(['Asia/Taipei', 'Asia/Hong_Kong', 'Asia/Macau'])

const stripNoise = (text: string) => text
  .replace(/https?:\/\/\S+/gi, ' ')
  .replace(/<[@#:a-z!&]*[\w:]*\d+>/gi, ' ')
  .replace(/[\d]+/g, ' ')

// The member's own words inside a request instruction. The Discord adapter appends them to a restatement as `Member's words: "…"`;
// the restatement is written by a model, so only the quoted part counts.
export function memberWords(instruction: string | null | undefined): string {
  if (!instruction) return ''
  const marker = instruction.indexOf('Member\'s words: "')
  return marker >= 0 ? instruction.slice(marker + 'Member\'s words: "'.length).replace(/"\s*$/, '') : instruction
}

export type LetterCounts = { han: number; kana: number; hangul: number; latin: number; latinWords: number }

export function countLetters(text: string): LetterCounts {
  const counts: LetterCounts = { han: 0, kana: 0, hangul: 0, latin: 0, latinWords: 0 }
  const clean = stripNoise(text)
  counts.latinWords = clean.match(/\p{Script=Latin}+/gu)?.length ?? 0
  for (const char of clean) {
    if (/\p{Script=Han}/u.test(char)) counts.han++
    else if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(char)) counts.kana++
    else if (/\p{Script=Hangul}/u.test(char)) counts.hangul++
    else if (/\p{Script=Latin}/u.test(char)) counts.latin++
  }
  return counts
}

// Japanese: enough kana next to the ideographs (a single の in a Chinese place name does not count).
// Chinese: the ideographs outweigh the Latin words, one and a half ideographs to a word (a Chinese message with English place names
// stays Chinese, an English one with a Chinese place name stays English), then Traditional or Simplified by the forms used, then by the trip time zone.
// Everything else, including no letters at all: English.
export function detectLanguage(texts: readonly (string | null | undefined)[], timezone?: string): MemberLanguage {
  const total: LetterCounts = { han: 0, kana: 0, hangul: 0, latin: 0, latinWords: 0 }
  let traditional = 0
  let simplified = 0
  for (const text of texts) {
    if (!text) continue
    const counts = countLetters(text)
    total.han += counts.han; total.kana += counts.kana; total.hangul += counts.hangul; total.latin += counts.latin; total.latinWords += counts.latinWords
    for (const char of text) {
      if (traditionalForms.has(char)) traditional++
      else if (simplifiedForms.has(char)) simplified++
    }
  }
  const cjk = total.han + total.kana
  if (total.kana >= 3 && total.kana * 100 >= total.han * 15 && cjk * 2 >= total.latinWords * 3) return japanese
  if (total.han > 0 && total.han * 2 >= total.latinWords * 3) {
    if (traditional !== simplified) return traditional > simplified ? traditionalChinese : simplifiedChinese
    return timezone && traditionalZones.has(timezone) ? traditionalChinese : simplifiedChinese
  }
  return english
}

// The language for one trip: the request and every source a member wrote.
export function membersLanguage(request: { instruction?: string | null }, sources: readonly { text: string }[], timezone?: string): MemberLanguage {
  return detectLanguage([memberWords(request.instruction), ...sources.map(source => source.text.slice(0, 2000))], timezone)
}

const englishWords = new Set(`the is are was were to of and for with this that these those may be not it its on at in from please check
  by or but as if then than also should would could can will have has had your you we our they their there here before after
  because while when where which who what so no yes only just still about over under between into`.split(/\s+/))

// Common words that English does not use. Words English shares (die, was, an, in, me, son, pie, per) are left out on purpose.
const foreignWords = new Set(`und der das ist nicht bitte ein eine einen mit für auf von zu den dem im sind wird oder aber auch noch nur wenn
  le la les est que des une pour avec pas dans sur sont mais aussi ou
  el los las es una por para con del se pero también está son
  `.split(/\s+/).filter(Boolean))

function wordsOf(text: string): string[] {
  return stripNoise(text).toLowerCase().match(/\p{Script=Latin}+/gu) ?? []
}

export type TextKind = 'sentence' | 'label'

// True when a member-facing text is not in the members' language. Conservative on purpose: a place name in another script inside a
// sentence, a short label, and text with no letters all pass.
export function offLanguage(text: string, language: MemberLanguage, kind: TextKind = 'sentence'): boolean {
  const counts = countLetters(text)
  const cjk = counts.han + counts.kana + counts.hangul
  if (language.code === 'en') {
    if (cjk > counts.latin && cjk >= (kind === 'label' ? 10 : 6)) return true
    const words = wordsOf(text)
    const foreign = words.filter(word => foreignWords.has(word)).length
    const known = words.filter(word => englishWords.has(word)).length
    return (foreign >= 2 && known === 0) || (foreign >= 3 && foreign > known * 2)
  }
  if (language.code === 'zh-Hant' || language.code === 'zh-Hans') {
    // Twelve or more letters that are mostly Latin and read as English sentences (English place names alone do not).
    return counts.latin + cjk >= 12 && counts.han * 3 < counts.latin && wordsOf(text).filter(word => englishWords.has(word)).length >= 3
  }
  return false
}
