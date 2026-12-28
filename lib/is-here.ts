export function isHere(host: string, hostname: string) {
  const [name, asked] = [hostname.toLowerCase(), host.toLowerCase()]
  return name === asked || name.startsWith(`${asked}.`) || name.startsWith(`${asked}-`)
}
