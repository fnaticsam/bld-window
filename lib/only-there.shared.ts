const reasons: Record<string, string> = {
  too_long: 'It is too long to show whole here.',
  hidden_text: 'It has hidden characters in it.',
  helper: 'It is open in the terminal now, so it takes no answer from here.',
  plan: 'Leaving plan mode takes no answer from here.',
  quotes: 'It has a quotation mark that could be mistaken for part of your answer.',
  line_break: 'It has a line break inside a question or a choice.',
  same_words: 'Two of its questions or choices have the same words.',
  unknown_field: 'It has a part that cannot be shown here.',
}

export const inItsTerminal = (why: string, host: string) =>
  `${why} Answer in its terminal on ${host}.`

export const onlyThere = (reason: string, host: string) => {
  if (reason === 'no_answer') return `${host} does not answer now.`
  return reason === 'not_allowed'
    ? `${host} lets this window look, but not answer. Answer in its terminal there, or run there: bld join`
    : inItsTerminal(
        Object.hasOwn(reasons, reason) ? reasons[reason] : 'This takes no answer from here.',
        host,
      )
}
