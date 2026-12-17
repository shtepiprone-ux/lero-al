/**
 * The month and weekday names `formatters.ts` composes dates from: the six `common.calendar_*` keys of `messages/{sq,en,uk,it}.json`, kept here as data so the browser's
 * bundle does not carry the four whole text catalogues for them (Task 1002). `src/lib/__tests__/calendarNames.test.ts` holds this file equal to the four files of `messages/`.
 * This file imports nothing at run time.
 */
export interface CalendarNames {
  calendar_months: string[]
  calendar_months_short: string[]
  calendar_months_formatting: string[]
  calendar_month_year_suffix: string
  calendar_summary_order: string
  calendar_weekdays_short: string[]
}

export const CALENDAR_NAMES: Record<'sq' | 'en' | 'uk' | 'it', CalendarNames> = {
  sq: {
    calendar_months: ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'],
    calendar_months_formatting: ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'],
    calendar_months_short: ['jan', 'shk', 'mar', 'pri', 'maj', 'qer', 'korr', 'gush', 'sht', 'tet', 'nën', 'dhj'],
    calendar_weekdays_short: ['hën', 'mar', 'mër', 'enj', 'pre', 'sht', 'die'],
    calendar_month_year_suffix: '',
    calendar_summary_order: 'day_month',
  },
  en: {
    calendar_months: ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'],
    calendar_months_formatting: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    calendar_months_short: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    calendar_weekdays_short: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    calendar_month_year_suffix: '',
    calendar_summary_order: 'month_day',
  },
  uk: {
    calendar_months: ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень', 'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'],
    calendar_months_formatting: ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'],
    calendar_months_short: ['січ.', 'лют.', 'бер.', 'квіт.', 'трав.', 'черв.', 'лип.', 'серп.', 'вер.', 'жовт.', 'лист.', 'груд.'],
    calendar_weekdays_short: ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд'],
    calendar_month_year_suffix: ' р.',
    calendar_summary_order: 'day_month',
  },
  it: {
    calendar_months: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
    calendar_months_formatting: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
    calendar_months_short: ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'],
    calendar_weekdays_short: ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'],
    calendar_month_year_suffix: '',
    calendar_summary_order: 'day_month',
  },
}
