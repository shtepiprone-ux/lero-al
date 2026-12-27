/**
 * The times of the chats (Task 1245, owner 2026-12-23: the time as Telegram shows it, in the browser's own time zone). Every moment is built from local parts, so the expected text
 * is the same in any time zone the test runs in.
 */
import { describe, expect, it } from 'vitest'
import { chatClock, chatDay, chatListTime } from '../chatTime'

const at = (year: number, month: number, day: number, hours = 12, minutes = 0) => new Date(year, month - 1, day, hours, minutes).toISOString()
/** a Wednesday morning */
const NOW = new Date(2026, 11, 23, 9, 0)

describe('the time of a message', () => {
  it('[TIME-CLOCK] is the clock of the locale', () => {
    expect([chatClock(at(2026, 12, 23, 16, 11), 'uk'), chatClock(at(2026, 12, 23, 16, 11), 'en')]).toEqual(['16:11', '04:11 PM'])
  })
})

describe('the time of a row of the list', () => {
  it('[TIME-LIST] is the clock on the same day, the weekday within the six days before, else the weekday and the date', () => {
    expect([
      chatListTime(at(2026, 12, 23, 0, 5), 'uk', NOW),
      chatListTime(at(2026, 12, 22, 23, 59), 'uk', NOW),
      chatListTime(at(2026, 12, 17), 'uk', NOW),
      chatListTime(at(2026, 12, 16), 'uk', NOW),
      chatListTime(at(2026, 12, 11), 'en', NOW),
    ]).toEqual(['00:05', 'Вт', 'Чт', 'Середа, 16.12.2026', 'Friday, 12/11/2026'])
  })
})

describe('the name of a day over its messages', () => {
  it('[TIME-DAY] is the day and the month, with the year only when it is another one', () => {
    expect([
      chatDay(at(2026, 12, 23), 'uk', NOW),
      chatDay(at(2026, 10, 11), 'en', NOW),
      chatDay(at(2025, 10, 11), 'uk', NOW),
      chatDay(at(2025, 10, 11), 'en', NOW),
      chatDay(at(2026, 10, 11), 'it', NOW),
    ]).toEqual(['23 грудня', 'October 11', '11 жовтня 2025 р.', 'October 11, 2025', '11 ottobre'])
  })
})
