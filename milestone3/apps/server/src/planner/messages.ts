// The warnings the planner writes in code (not the model), in the members' language. One small builder per message, one table per language.
// English is the default. Codes never change, only the text. Place names are inserted as they are.
import type { MemberLanguage } from './language.js'

export const usualHoursNote = {
  en: ' (usual weekly hours; holidays may differ)',
  'zh-Hant': '（依平常每週營業時間，假日可能不同）',
  'zh-Hans': '（按常规每周营业时间，节假日可能不同）',
  ja: '（通常の週間営業時間によるもので、祝日は異なる場合があります）',
} as const

// "X twice" for one date, "A and B" for two, "A, B and C" for more.
export function joinDates(dates: readonly string[]): string {
  const unique = [...new Set(dates)]
  return unique.length === 1 ? `${unique[0]} twice` : unique.length === 2 ? unique.join(' and ') : unique.slice(0, -1).join(', ') + ' and ' + unique.at(-1)
}

type Hours = { names: string[]; date: string | null }
type Closed = { name: string; date: string; usual: boolean }
type OpenOnly = Closed & { open: string; when: string }
// `basis` is where the minutes came from: Google's transit for a typical week, a rough figure read from the web, or null for Google's own time.
type Tight = { from: string; to: string; minutes: number; basis: 'typical_week' | 'web' | null; gap: number; start: string; end: string; date: string }
type Repeat = { name: string; dates: readonly string[] }

type Texts = {
  hoursUnknown(input: Hours): string
  closed(input: Closed): string
  openOnly(input: OpenOnly): string
  travelTight(input: Tight): string
  duplicate(input: Repeat): string
  stillThere(input: { name: string }): string
  travelEstimated(input: { count: number }): string
  nothingToChange: string
}

const en: Texts = {
  hoursUnknown: ({ names, date }) => {
    const listed = names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more places`
      : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
    return `Opening hours are not known for ${listed}${date ? ` on ${date}` : ''}. Check them before you go.`
  },
  closed: ({ name, date, usual }) => `${name} is closed on ${date}${usual ? usualHoursNote.en : ''}.`,
  openOnly: ({ name, date, usual, open, when }) => `${name} is open ${open} on ${date}${usual ? usualHoursNote.en : ''}, not ${when}.`,
  travelTight: ({ from, to, minutes, basis, gap, start, end, date }) =>
    `${from} to ${to} takes about ${minutes} min${basis === 'typical_week' ? ' (typical-week estimate)' : basis === 'web' ? ' (rough estimate from web sources)' : ''}, but ${gap} min are planned between ${start} and ${end} on ${date}.`,
  duplicate: ({ name, dates }) => `${name} is scheduled on ${joinDates(dates)}. Check that you want to visit it more than once.`,
  travelEstimated: ({ count }) => `${count === 1 ? '1 travel time is a rough estimate' : `${count} travel times are rough estimates`} from web sources, because Google has no transit data for this area. Check ${count === 1 ? 'it' : 'them'} before you go.`,
  stillThere: ({ name }) => `You asked to remove ${name}, but it is still in this plan. Ask again or remove it in the app before you apply.`,
  nothingToChange: 'Nothing needs to change: the itinerary stays as it is.',
}

const listOf = (names: string[], more: (rest: number) => string) => names.length > 4 ? names.slice(0, 4).join('、') + more(names.length - 4) : names.join('、')

const zhHant: Texts = {
  hoursUnknown: ({ names, date }) => `${listOf(names, rest => ` 等共 ${rest + 4} 個地點`)} ${date ? `於 ${date} ` : ''}的營業時間不明，出發前請先確認。`,
  closed: ({ name, date, usual }) => `${name} 於 ${date} 公休${usual ? usualHoursNote['zh-Hant'] : ''}。`,
  openOnly: ({ name, date, usual, open, when }) => `${name} 於 ${date} 的營業時間為 ${open}${usual ? usualHoursNote['zh-Hant'] : ''}，不是 ${when}。`,
  travelTight: ({ from, to, minutes, basis, gap, start, end, date }) =>
    `${from} 到 ${to} 約需 ${minutes} 分鐘${basis === 'typical_week' ? '（依平常一週的班次估計）' : basis === 'web' ? '（依網路資料的粗略估計）' : ''}，但 ${date} 的 ${start} 到 ${end} 之間只預留了 ${gap} 分鐘。`,
  duplicate: ({ name, dates }) => {
    const unique = [...new Set(dates)]
    return `${name} ${unique.length === 1 ? `在 ${unique[0]} 排了兩次` : `排在 ${unique.join('、')}`}。請確認是否真的要去不只一次。`
  },
  travelEstimated: ({ count }) => `有 ${count} 段交通時間是依網路資料的粗略估計，因為 Google 在此地區沒有大眾運輸資料。出發前請再確認。`,
  stillThere: ({ name }) => `你要求拿掉 ${name}，但這份行程裡還有它。套用前請再說一次，或在 App 裡自己移除。`,
  nothingToChange: '不需要更動，行程維持原樣。',
}

const zhHans: Texts = {
  hoursUnknown: ({ names, date }) => `${listOf(names, rest => ` 等共 ${rest + 4} 个地点`)} ${date ? `于 ${date} ` : ''}的营业时间不明，出发前请先确认。`,
  closed: ({ name, date, usual }) => `${name} 于 ${date} 休息${usual ? usualHoursNote['zh-Hans'] : ''}。`,
  openOnly: ({ name, date, usual, open, when }) => `${name} 于 ${date} 的营业时间为 ${open}${usual ? usualHoursNote['zh-Hans'] : ''}，不是 ${when}。`,
  travelTight: ({ from, to, minutes, basis, gap, start, end, date }) =>
    `${from} 到 ${to} 约需 ${minutes} 分钟${basis === 'typical_week' ? '（按一般周间估算）' : basis === 'web' ? '（按网络资料的粗略估计）' : ''}，但 ${date} 的 ${start} 到 ${end} 之间只预留了 ${gap} 分钟。`,
  duplicate: ({ name, dates }) => {
    const unique = [...new Set(dates)]
    return `${name} ${unique.length === 1 ? `在 ${unique[0]} 排了两次` : `排在 ${unique.join('、')}`}。请确认是否真的要去不止一次。`
  },
  travelEstimated: ({ count }) => `有 ${count} 段交通时间是按网络资料的粗略估计，因为 Google 在此地区没有公共交通数据。出发前请再确认。`,
  stillThere: ({ name }) => `你要求去掉 ${name}，但这份行程里还有它。应用前请再说一次，或在 App 里自己移除。`,
  nothingToChange: '不需要改动，行程保持原样。',
}

const ja: Texts = {
  hoursUnknown: ({ names, date }) => `${listOf(names, rest => ` ほか${rest}か所`)}の${date ? ` ${date} の` : ''}営業時間が不明です。出発前にご確認ください。`,
  closed: ({ name, date, usual }) => `${name} は ${date} は休業です${usual ? usualHoursNote.ja : ''}。`,
  openOnly: ({ name, date, usual, open, when }) => `${name} の ${date} の営業時間は ${open}${usual ? usualHoursNote.ja : ''}で、${when} ではありません。`,
  travelTight: ({ from, to, minutes, basis, gap, start, end, date }) =>
    `${from} から ${to} までは約 ${minutes} 分${basis === 'typical_week' ? '（通常の週のおおよその目安）' : basis === 'web' ? '（ウェブ上の情報による大まかな目安）' : ''}かかりますが、${date} の ${start} から ${end} の間は ${gap} 分しかありません。`,
  duplicate: ({ name, dates }) => {
    const unique = [...new Set(dates)]
    return `${name} は ${unique.length === 1 ? `${unique[0]} に2回` : unique.join('、')}入っています。何度も訪れる予定で問題ないかご確認ください。`
  },
  travelEstimated: ({ count }) => `${count} 区間の移動時間は、このエリアでは Google に公共交通のデータがないため、ウェブ上の情報による大まかな目安です。出発前にご確認ください。`,
  stillThere: ({ name }) => `${name} を外すよう依頼されましたが、この旅程にまだ入っています。適用する前にもう一度依頼するか、アプリで外してください。`,
  nothingToChange: '変更の必要はありません。旅程はそのままです。',
}

const table: Record<MemberLanguage['code'], Texts> = { en, 'zh-Hant': zhHant, 'zh-Hans': zhHans, ja }

export const planMessages = (language: Pick<MemberLanguage, 'code'> | undefined): Texts => table[language?.code ?? 'en']
