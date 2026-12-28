import { chromium } from 'playwright-core'
import { expect, it } from 'vitest'
import { browserBinary } from '../../../browser/server.ts'
import { framed } from '../../frame.shared.ts'
import { confined } from '../../page-confine.ts'

const report = (from: string) =>
  `<script>top.postMessage('${from}: ' + typeof RTCPeerConnection, '*')</script>`
const quoted = (text: string) => JSON.stringify(text).replaceAll('</', '<\\/')

it('leaves a page and every frame it makes without WebRTC', async () => {
  const page = `${report('page')}
    <iframe srcdoc="${report('written').replaceAll('"', '&quot;')}"></iframe><script>
    String.prototype.replace = () => ''
    const frame = () => document.body.appendChild(document.createElement('iframe'))
    frame().srcdoc = ${quoted(report('property'))}
    frame().setAttribute('srcdoc', ${quoted(report('attribute'))})
    document.body.insertAdjacentHTML('beforeend', '<iframe srcdoc="' + ${quoted(report('markup'))} + '"></iframe>')
    frame().src = 'javascript:' + ${quoted(quoted(report('address')))}
    onload = () => { frame().srcdoc = ${quoted("<script>top.postMessage('end', '*')</script>")} }
    </script>`
  const browser = await chromium.launch({ executablePath: await browserBinary() })
  try {
    const tab = await browser.newPage()
    await tab.goto('data:text/html,<title>Cockpit</title>')
    const heard = await tab.evaluate(
      (html) =>
        new Promise<string[]>((resolve) => {
          const messages: string[] = []
          addEventListener('message', ({ data }) => {
            if (data === 'end') resolve(messages.toSorted())
            else messages.push(data as string)
          })
          const frame = document.createElement('iframe')
          frame.setAttribute('sandbox', 'allow-scripts')
          frame.srcdoc = html
          document.body.append(frame)
        }),
      framed(confined(page)),
    )
    expect(heard).toEqual(['attribute: undefined', 'page: undefined', 'property: undefined'])
  } finally {
    await browser.close()
  }
})
