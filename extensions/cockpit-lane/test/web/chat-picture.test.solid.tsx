import { createSignal, flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { api } from '../../../../web/src/sdk/client.ts'
import { ChatPicture } from '../../chat-picture.solid.tsx'

// A chat read again in the moment its picture arrived left that picture on "Loading…" for good.
it('shows a picture whose chat is read again just as it arrives', async () => {
  let see = () => {}
  vi.stubGlobal('IntersectionObserver', function (changed: (all: object[]) => void) {
    see = () => changed([{ isIntersecting: true }])
    return { observe() {}, disconnect() {} }
  })
  const answer = Promise.withResolvers<never>()
  const asked = vi.spyOn(api, 'action').mockReturnValue(answer.promise)
  const chat = () => ({ place: 'my-app', lane: 'l-1', session: 's' })
  const [now, setNow] = createSignal(chat())
  const container = renderSolid(() => <ChatPicture chat={now()} from={{ at: 1, index: 0 }} />)
  flush()
  see()
  flush()
  await vi.waitFor(() => expect(asked).toHaveBeenCalled())
  answer.resolve({ state: 'shown', mimeType: 'image/png', data: 'AAAA' } as never)
  await Promise.resolve()
  setNow(chat())
  await vi.waitFor(() => expect(container.querySelector('img')).not.toBeNull())
})
