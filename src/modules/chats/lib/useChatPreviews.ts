import { useEffect, useState } from 'react'

/**
 * what was read for a file, by the file's id: the address of its picture in memory, or null when the route says there is none. A chat opened again shows it at once; the browser drops
 * it all when the tab is closed or reloaded, and nothing is on disk
 */
const read = new Map<string, string | null>()
/** the reads on their way, so one picture is asked for once however many places want it */
const reading = new Map<string, Promise<string | null>>()

/** The route answers after the same check of the chat as the download. 404 is kept: a picture is made before its message. Any other failure is not kept, so it is asked again. */
function readPreview(fileId: string): Promise<string | null> {
  const known = read.get(fileId)
  if (known !== undefined) return Promise.resolve(known)
  let asked = reading.get(fileId)
  if (!asked) {
    asked = fetch(`/api/chats/files/${fileId}?preview=1`, { cache: 'no-store' })
      .then(async (answer) => {
        if (answer.status === 404) read.set(fileId, null)
        if (!answer.ok) return null
        const url = URL.createObjectURL(await answer.blob())
        read.set(fileId, url)
        return url
      })
      .catch(() => null)
      .finally(() => reading.delete(fileId))
    reading.set(fileId, asked)
  }
  return asked
}

/** The pictures of the open thread's photos and PDFs by file id: an address to show, null for one there is none of, nothing while it is on its way. */
export function useChatPreviews(fileIds: readonly string[]): Readonly<Record<string, string | null>> {
  const [previews, setPreviews] = useState<Record<string, string | null>>(() => Object.fromEntries(fileIds.flatMap((id) => {
    const url = read.get(id)
    return url === undefined ? [] : [[id, url]]
  })))
  const wanted = fileIds.join(' ')

  useEffect(() => {
    let left = false
    for (const id of wanted.split(' ').filter(Boolean)) {
      void readPreview(id).then((url) => {
        if (!left) setPreviews((now) => (now[id] === url ? now : { ...now, [id]: url }))
      })
    }
    return () => { left = true }
  }, [wanted])

  return previews
}
