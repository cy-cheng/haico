// "Day 3 · Sun 2027-04-04": a trip day by its number (Day 1 is the first date) and weekday, so a member's "Day 3" can be matched to a date.
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function dayNumber(date: string, firstDate: string): number {
  return Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(firstDate + 'T00:00:00Z')) / 86_400_000) + 1
}

// Trip days are calendar dates, so the weekday of the date does not depend on the time zone.
export function dayLabel(date: string, firstDate: string): string {
  return `Day ${dayNumber(date, firstDate)} · ${weekdays[new Date(date + 'T00:00:00Z').getUTCDay()]} ${date}`
}
