export function pageRuntime(files: Record<string, string>) {
  const keyOf = (address: string | null) => {
    if (!address || /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(address)) return undefined
    const parts: string[] = []
    let path = address.split(/[?#]/)[0]
    try {
      path = decodeURIComponent(path)
    } catch (error) {
      if (!(error instanceof URIError)) throw error
    }
    for (const part of path.split('/')) {
      if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop()
      else if (part !== '.' && part !== '') parts.push(part)
    }
    const key = parts.join('/')
    return Object.hasOwn(files, key) ? key : undefined
  }

  const memory = () => {
    const values = new Map<string, string>()
    return {
      getItem: (key: string | number) => values.get(String(key)) ?? null,
      setItem: (key: string | number, value: string | number) =>
        void values.set(String(key), String(value)),
      removeItem: (key: string | number) => void values.delete(String(key)),
      clear: () => values.clear(),
      key: (index: number) => [...values.keys()][index] ?? null,
      get length() {
        return values.size
      },
    }
  }
  for (const name of ['localStorage', 'sessionStorage'])
    Object.defineProperty(window, name, { value: memory(), configurable: true })

  const served = new WeakSet<Node>()
  const serve = (node: Node) => {
    if (!(node instanceof HTMLScriptElement) || served.has(node)) return false
    const key = keyOf(node.getAttribute('src'))
    if (key === undefined) return false
    served.add(node)
    node.removeAttribute('src')
    node.text = files[key]
    return true
  }
  const loaded = (node: Node) => queueMicrotask(() => node.dispatchEvent(new Event('load')))
  const { appendChild, insertBefore } = Node.prototype as unknown as {
    appendChild: (node: Node) => Node
    insertBefore: (node: Node, before: Node | null) => Node
  }
  Node.prototype.appendChild = function <T extends Node>(node: T) {
    const ours = this.isConnected && serve(node)
    const result = appendChild.call(this, node) as T
    if (ours) loaded(node)
    return result
  }
  Node.prototype.insertBefore = function <T extends Node>(node: T, before: Node | null) {
    const ours = this.isConnected && serve(node)
    const result = insertBefore.call(this, node, before) as T
    if (ours) loaded(node)
    return result
  }
  const { write } = document as unknown as { write: (html: string) => void }
  document.write = (...parts: string[]) => {
    const html = parts
      .join('')
      .replace(
        /<script\b([^>]*?)\ssrc\s*=\s*["']?([^"'\s>]+)["']?([^>]*)>\s*<\/script\s*>/gi,
        (tag, before: string, address: string, after: string) => {
          const key = keyOf(address)
          return key === undefined
            ? tag
            : `<script${before}${after}>${files[key].replace(/<\/(script)/gi, '<\\/$1')}</script>`
        },
      )
    write.call(document, html)
  }

  const picture = (element: Element) => {
    if (element instanceof HTMLImageElement) {
      const key = keyOf(element.getAttribute('src'))
      if (key !== undefined) element.src = files[key]
    }
    const style = element.getAttribute('style')
    if (!style?.includes('url(')) return
    const next = style.replace(
      /url\(\s*(["']?)([^"')]+)\1\s*\)/gi,
      (all, _quote, address: string) => {
        const key = keyOf(address)
        return key === undefined ? all : `url("${files[key]}")`
      },
    )
    if (next !== style) element.setAttribute('style', next)
  }
  new MutationObserver((changes) => {
    for (const { type, target, addedNodes } of changes) {
      if (type === 'attributes') picture(target as Element)
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue
        picture(node)
        for (const inside of node.querySelectorAll('img, [style*="url("]')) picture(inside)
      }
    }
  }).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['src', 'style'],
  })

  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (!link || event.defaultPrevented) return
    event.preventDefault()
    const address = link.getAttribute('href') ?? ''
    if (address.startsWith('#')) location.hash = address
  })
  Object.defineProperty(window, '__openHash', {
    value: (address: string | URL) => {
      const hash = String(address)
      if (hash.startsWith('#')) location.hash = hash
    },
  })
  for (const name of ['pushState', 'replaceState'] as const) {
    const change = history[name]
    history[name] = (state, title, address) => {
      const hash = address === undefined || address === null ? '' : String(address)
      const at = hash.indexOf('#')
      change.call(history, state, title, at < 0 ? undefined : `about:srcdoc${hash.slice(at)}`)
    }
  }
}
