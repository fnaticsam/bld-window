export const pagePolicy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "require-trusted-types-for 'script'",
  'trusted-types default',
].join('; ')

const policyFirst = `<html><head><meta http-equiv="Content-Security-Policy" content="${pagePolicy}">`

const escaped = (html: string) =>
  html.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

export function framed(page: string) {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(page)?.[0] ?? ''
  const inner = doctype + policyFirst + page.slice(doctype.length)
  return `<!doctype html>${policyFirst}<style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block;overflow:hidden}</style></head><body><iframe title="Prototype" sandbox="allow-scripts" allow="" referrerpolicy="no-referrer" srcdoc="${escaped(inner)}"></iframe></body></html>`
}
