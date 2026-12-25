import 'server-only'
import { createNotification } from '@/modules/notifications/lib/createNotification'

export type ArbitrationEvent = 'started' | 'in_review' | 'done'

/** the Albanian text stored with the entry; a reader sees the entry in their own language by its template */
const ARBITRATION_NOTIFY_SQ: Record<ArbitrationEvent, { title: (listing: string) => string; body: string }> = {
  started: { title: (listing) => `Arbitrazh i hapur në bisedë: ${listing}`, body: 'Pala tjetër hapi një arbitrazh. Hapni bisedën për ta parë.' },
  in_review: { title: (listing) => `Arbitrazhi po shqyrtohet: ${listing}`, body: 'Administrata po e shqyrton. Hapni bisedën për ta parë.' },
  done: { title: (listing) => `Arbitrazhi përfundoi: ${listing}`, body: 'Vendimi është në bisedë. Hapni bisedën për ta lexuar.' },
}

/**
 * The bell entries of an arbitration (Task 1238): one for each person given, with the listing's title and the link of the chat. The entry holds no reason and no decision, so
 * neither leaves the chat. A side that is gone (null) gets none. No letter is sent. It never throws: the arbitration is already stored, and a failure here changes nothing for
 * the person whose call it was. The log line carries an outcome code only.
 */
export async function notifyArbitration(notice: { chatId: string; listingTitle: string; userIds: (string | null)[] }, event: ArbitrationEvent): Promise<void> {
  const { chatId, listingTitle, userIds } = notice
  const text = ARBITRATION_NOTIFY_SQ[event]
  await Promise.all(userIds.filter((userId): userId is string => typeof userId === 'string').map(async (userId) => {
    try {
      await createNotification({
        userId,
        type: 'support_reply',
        title: text.title(listingTitle),
        body: text.body,
        link: `/messages?chat=${chatId}`,
        templateId: `chat_arbitration_${event}`,
        templateParams: { listingName: listingTitle },
      })
    } catch {
      console.error('[arbitration-notice]', { outcome: 'notice_failed' })
    }
  }))
}
