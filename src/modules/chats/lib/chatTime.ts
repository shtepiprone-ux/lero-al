import { differenceInCalendarDays, format, isSameYear } from 'date-fns'
import { enUS, it, sq, uk, type Locale } from 'date-fns/locale'
import { CALENDAR_NAMES } from '@/lib/calendarNames'
import { formatClockTime, formatDate } from '@/lib/formatters'

/**
 * The times of the chats, written as Telegram writes them (owner, 2026-12-23), in the time zone of whoever runs this. Call them in the browser: a server's zone is not the reader's.
 */

/** the full weekday names; the short ones and the months are the project's own calendar names */
const WEEKDAYS: Record<string, Locale> = { en: enUS, it, sq, uk }

const namesOf = (locale: string) => CALENDAR_NAMES[locale as keyof typeof CALENDAR_NAMES] ?? CALENDAR_NAMES.en
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** the time under a message */
export const chatClock = formatClockTime

/** the day over its messages: the day and the month, and the year when it is not the year of `now` */
export function chatDay(iso: string, locale: string, now: Date): string {
  const date = new Date(iso)
  const names = namesOf(locale)
  const month = names.calendar_months_formatting[date.getMonth()]
  const monthFirst = names.calendar_summary_order === 'month_day'
  const day = monthFirst ? `${month} ${date.getDate()}` : `${date.getDate()} ${month}`
  if (isSameYear(date, now)) return day
  return `${day}${monthFirst ? ',' : ''} ${date.getFullYear()}${names.calendar_month_year_suffix}`
}

/** the time of a row of the list: the clock on the day of `now`, the weekday within the six days before it, else the weekday and the date */
export function chatListTime(iso: string, locale: string, now: Date): string {
  const date = new Date(iso)
  const days = differenceInCalendarDays(now, date)
  if (days <= 0) return formatClockTime(iso, locale)
  if (days < 7) return capital(namesOf(locale).calendar_weekdays_short[(date.getDay() + 6) % 7])
  return `${capital(format(date, 'EEEE', { locale: WEEKDAYS[locale] ?? enUS }))}, ${formatDate(iso, locale)}`
}
