const longestName = 80
const nameOf = (name: string) =>
  name
    .replaceAll(/[\s\u0085]+/g, ' ')
    .trim()
    .slice(0, longestName)

export type Origin = { name: string; place: string; mine: boolean; worker?: string }

export function sentOn(text: string, { name, place, mine, worker }: Origin) {
  const said = worker === undefined ? 'my message there' : 'a message to it'
  const by = mine ? said : 'in its own words'
  const quoted = text
    .trim()
    .split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/)
    .map((line) => (line ? `> ${line}` : '>'))
  return [`From ${nameOf(name)} in ${nameOf(place)}, ${by}:`, '', ...quoted, ''].join('\n')
}
