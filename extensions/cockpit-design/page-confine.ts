type Policies = {
  createPolicy: (
    name: string,
    rules: Record<string, (text: string, type: string, sink: string) => string | null>,
  ) => unknown
}

function confine() {
  const page = window as unknown as Record<string, unknown> & { trustedTypes?: Policies }
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'XSLTProcessor'])
    delete page[name]
  const again = `<script>(${confine.toString()})()</script>`
  const inert = (html: string) => html.replace(/<(?=!entity|(?:[^\s<>/]*:)?iframe[\s/>])/gi, '<x-')
  Object.freeze(String.prototype)
  Object.freeze(RegExp.prototype)
  page.trustedTypes?.createPolicy('default', {
    createHTML: (html, _type, sink) =>
      sink === 'HTMLIFrameElement srcdoc'
        ? inert(html).replace(/^(?:\s*<!doctype[^>]*>)?/i, (doctype) => doctype + again)
        : inert(html),
    createScriptURL: (address) => address,
    createScript: (code, _type, sink) => (sink === 'Location href' ? null : code),
  })
}

export const confined = (html: string) =>
  `<script>(${confine.toString().replaceAll('</script', '<\\/script')})()</script>${html.replaceAll(/<(?=iframe[\s/>])/gi, '<x-')}`
