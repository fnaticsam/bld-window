export type Heading = { title: string; element: HTMLElement }

const longestKey = 6
const dayFirst = /^\d{1,2} [A-Z][a-z]{2} \d{4} · /
const textOf = (element: Element) => (element.textContent ?? '').trim()

function dressTable(table: Element) {
  const labels = [...table.querySelectorAll('th')].map(textOf)
  const rows = [...table.querySelectorAll('tbody tr')].map((row) => [...row.children])
  const many = labels.length > 2
  table.classList.toggle('is-stack', many)
  table.classList.toggle('is-wide', labels.length > 5)
  if (many && rows.length && rows.every(([first]) => textOf(first).length <= longestKey))
    for (const [first] of [[table.querySelector('th')!], ...rows]) first.classList.add('is-key')
  for (const row of rows)
    for (const [index, cell] of row.entries()) cell.setAttribute('data-label', labels[index] ?? '')
}

export function dressed(root: HTMLElement): Heading[] {
  root.querySelectorAll('.table').forEach(dressTable)
  for (const link of root.querySelectorAll('a[href^="#/"]')) link.removeAttribute('target')
  for (const item of root.querySelectorAll('li')) {
    const lead = item.querySelector(
      ':scope > strong:first-child, :scope > p:first-child > strong:first-child',
    )
    if (!lead || !dayFirst.test(textOf(lead)) || !textOf(item).startsWith(textOf(lead))) continue
    item.classList.add('is-dated')
    lead.classList.add('is-when')
  }
  for (const word of root.querySelectorAll('em'))
    word.classList.toggle('is-replaced', textOf(word).startsWith('Replaced on '))
  return [...root.querySelectorAll<HTMLElement>('h1, h2, h3')].map((element) => {
    element.tabIndex = -1
    return { title: textOf(element), element }
  })
}
