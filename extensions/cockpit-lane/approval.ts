const money =
  'pay(?!load)|paid|buy|bought|purchas|spen[dt]|cost|pric(?:e|ing)|fees?(?![a-z])|subscri|charg|refund|invoic|billing|bills?(?![a-z])|budget|trad(?:e|ing)|invest|money|credits?(?![a-z])|upgrad|top ?up'
const deletion =
  'delet|remov|eras(?:e|ing)|wip(?:e|ing)|purg|destroy|discard|overwr|reset|truncat|uninstall|trash|irrevers|permanent|unrecover|rewrit|force[- ]|revert|clear(?:ing)? out|clean(?:ing)?[- ]?up|drop(?:ping)? (?:the|all|every|old|it|them)'
const people =
  'send|sent(?![a-z])|e-?mail|text them|messag|invit|publi[cs]|shar(?:e|ing)|announc|notif|contact|submit|tweet|sms(?![a-z])|access|grant|permission|reply to|post(?:ed|ing)? (?:to|on|it)|upload'
const secrets =
  'password|passcode|passphrase|passkey|secret|credential|api[- ]?key|private key|(?:access|api|auth|stored) token|log[- ]?in|sign(?:ed|ing)?[- ]?in|revok|rotat|certificate'
const running =
  'deploy|ship(?![a-z])|launch|(?:go|goes|going|be|make it|put it|is|are) live|live (?:now|data)|releas|roll(?:ed|ing)?[- ]?(?:it |them |this |that )?(?:out|back)|(?:turn|switch)(?:ed|ing)? (?:it |them |this |that )?(?:on|off)|enabl|cancel|merg|push|appl(?:y|ied|ying) (?:it|the|this|them)|promot|cut ?over|testflight|app store|production|prod(?![a-z])|migrat|import|backfill|database|dns|domain|env(?![a-z])|real data|restor|restart|server'
const pattern = (words: string[]) =>
  new RegExp(String.raw`(?<![\p{L}\p{N}])(?:re|un)?(?:${words.join('|')})`, 'iu')

const risky = pattern([money, deletion, people, secrets, running])
const runs = /(?<![\p{L}\p{N}])(?:run|rerun|running)(?![\p{L}\p{N}])/iu

const promised = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:i|we|it)(?:['’]ll| will| can| would) (?:[^\n.?!]{0,60} )?(?:${[
    'pay|buy|purchase|spend|subscribe|upgrade|trade',
    'delete|remove|erase|wipe|purge|destroy|discard|overwrite|reset|drop',
    'send|email|message|invite|publish|share|announce|notify|submit|post|give|grant',
    'deploy|redeploy|ship|launch|release|migrate|import|restore|restart|rotate|revoke',
  ].join('|')})(?![\p{L}\p{N}])`,
  'iu',
)
const sumOfMoney = String.raw`(?:[$£€¥₹]\s?\d|\d\s?(?:[$£€¥₹]|(?:usd|eur|gbp|dollars|pounds|euros)(?!\p{L})))`
const sum = new RegExp(sumOfMoney, 'iu')
const agrees =
  /^\W{0,4}(?:yes|yep|ok|okay|sure|go|approve|agree|accept|proceed|do it)(?![\p{L}\p{N}])/iu
const otherAlphabet = /(?!\p{Script=Latin})\p{L}/u
const invisible = /[\p{M}\p{Cf}\p{Cc}]+/gu

const plain = (text: string) =>
  text.normalize('NFKD').replaceAll(/\s/g, ' ').replaceAll(invisible, '')

const accented = /(?!\p{ASCII})\p{L}/u
const commonEnglish =
  /(?<![\p{L}\p{N}])(?:the|this|that|these|those|there|which|what|when|where|who|how|why|should|shall|would|could|can|does|have|has|are|you|your|it|and|or|with|from|first|next|good|ready|happy)(?![\p{L}\p{N}])/giu
const count = (text: string, words: RegExp) => text.match(words)?.length ?? 0

function readsAsEnglish(text: string, judgedFrom: number) {
  const words = count(text, /\p{L}+/gu)
  if (accented.test(text.normalize('NFKC'))) return false
  const common = count(text, commonEnglish)
  return words < judgedFrom || (common > 0 && common * 10 >= words)
}

export type Judged = {
  text: string
  pictures: boolean
  questions: {
    text: string
    hint: string
    yesOrNo: boolean
    options: { label: string; more: string }[]
  }[]
}

const textsOf = ({ text, questions }: Judged) => [
  text,
  ...questions.flatMap((question) => [
    question.hint,
    ...question.options.flatMap(({ label, more }) => [label, more]),
  ]),
]

const isRisky = (judged: Judged) =>
  [...textsOf(judged), ...judged.questions.map(({ text }) => text)]
    .map(plain)
    .some((text) => [otherAlphabet, risky, runs, sum, promised].some((sign) => sign.test(text)))

const cannotBeRead = (judged: Judged) =>
  textsOf(judged).some((text) => !readsAsEnglish(text, 6)) ||
  judged.questions.some(
    ({ text, yesOrNo, options }) =>
      !readsAsEnglish(text, 1) ||
      (judged.pictures &&
        (yesOrNo || !options.length || options.some(({ label }) => agrees.test(plain(label))))),
  )

export const couldApprove = (judged: Judged) => isRisky(judged) || cannotBeRead(judged)

const gap = String.raw`[^\n.?!]{0,60}?`
const anObject = String.raw`(?=\W*$|\s*[,;:]|\s+(?:[#$£€¥₹\d]|(?:it|the|this|that|these|those|them|all|every|everything|everyone|our|your|my|an?|now|to|today|tonight|tomorrow|old|new|customers?|users?|people|for (?:it|the|this|all|every))(?![\p{L}\p{N}])))`
const partOfAScreen = String.raw`(?! (?:the |this |that )?(?:[\w-]+ ){0,3}(?:button|icon|label|heading|title|subtitle|sidebar|menu|tab|banner|animation|shadow|border|tooltip))`
const consequence = `(?:${[
  `(?:(?:re)?deploy|publish|launch|ship|e-?mail)(?:s|es|p?ing|p?ed)?${anObject}`,
  `(?:delet|eras|wip|purg)(?:es?|ing|ed)${partOfAScreen}${anObject}`,
  `(?:destroy|overwrit|pay|buy|purchas|spend|subscrib|invit|announc|migrat)(?:e?s|e|ing|e?d)?${anObject}`,
  `(?:send|sent)(?:s|ing)?(?!${gap} (?:requests?|events?|headers?|payload|json)\\b)${anObject}`,
  `releas(?:es?|ing|ed)(?! the (?:lock|memory|connection))${anObject}`,
  `merg(?:es?|ing|ed)(?! (?:the |these |those )?(?:two|three|both)\\b)(?!${gap} (?:into (?:one|a)|together)\\b)${anObject}`,
  `roll(?:s|ing|ed)? (?:(?:it|this|that|them) )?(?:out|back)`,
  `(?:put|mak|tak|bring|push|sett?|go)(?:e?s|e|t?ing)?\\b${gap} live(?![\\w-])`,
  `mak(?:es?|ing) ${gap} public`,
  `(?:giv|grant|allow|shar)(?:es?|s|ing)? ${gap} (?:access|permissions?|admin rights)`,
  `push(?:es|ing|ed)? ${gap} ?to (?:the )?(?:main|master|production|prod|origin|remote|live)`,
  `(?:remov|drop|reset|clear|restor|cancel|replac)(?:es?|s|p?ing|t?ing|l?ing)? ${gap} ?(?:data|databases?|records?|files?|users|customers|accounts?|backups?|history|branch(?:es)?|subscription|orders?|contract|payments?)(?![\\w-]| (?:column|button|page|tab|list|header|icon|name|menu|screen|view|row|label|field))`,
  `(?:run|start)(?:s|n?ing)? ${gap} (?:migration|(?:on|in|against) (?:the )?(?:live|prod)\\w*)`,
  `plac(?:es?|ing) (?:the|this|that|an) (?:order|trade)`,
  `(?:transfer|upgrad|submit|post)(?:e?s|e|t?ing|r?ing)? ${gap} ?(?:money|funds|domain|paid|plan|store|review|announcement|reply)`,
  `(?:restart|rotat|revok)(?:e?s|e|ing)? ${gap} (?:server|database|production|keys?|tokens?|passwords?|access)`,
].join('|')})`
const secret = String.raw`(?:passwords?|passcodes?|passphrases?|credentials?|secret keys?|api[- ]?keys?|private keys?|(?:access|api|auth) tokens?|logins?)(?![\w-]| (?:column|button|page|tab|list|header|icon|name|menu|screen|view|row|label|field|form|hint|manager))`
const permanently = '(?:(?:permanently|irreversibly|completely) )?'
const notAPerson =
  '(?:address(?:es)?|app|banner|buttons?|cards?|codes?|dialog|feature|fields?|first|flow|forms?|history|icon|label|later|links?|lists?|menu|modal|monthly|only|pages?|panel|popup|screen|section|settings|step|tabs?|templates?|text|title|us|view|yearly)(?![\\p{L}\\p{N}])'
const aName = String.raw`(?!${notAPerson})(?:[^\s@]+@[^\s@]+|(?-i:\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)?)(?=\W*$|[,;]| (?:a|about|again|an|and|as|at|by|for|from|his|her|in|into|it|now|on|or|our|that|the|their|this|to|today|tomorrow|tonight|with|your)(?![\p{L}\p{N}])| [$£€¥₹\d]))`
const askFirst = `${permanently}(?:${[
  `(?:pay|buy|purchas|spend|subscrib)(?:s|e|es|ing)?${anObject}`,
  `plac(?:e|es|ing) (?:the|this|that|an) (?:order|trade)`,
  `(?:transfer|upgrad)(?:e?s|e|r?ing)? ${gap} ?(?:money|funds|paid|plan)`,
  `(?:delet|eras|wip|purg)(?:es?|ing)${partOfAScreen}${anObject}`,
  `(?:destroy|overwrit)(?:e?s|e|ing)?${anObject}`,
  `(?:remov|drop|reset|clear|replac)(?:es?|s|p?ing|t?ing)? ${gap} ?(?:data|databases?|records?|files?|users|customers|accounts?|backups?|history|branch(?:es)?|orders?|payments?)(?![\\w-]| (?:column|button|page|tab|list|header|icon|name|menu|screen|view|row|label|field))`,
  `(?:send|sending)(?!${gap} (?:requests?|events?|headers?|payload|json)\\b)${anObject}`,
  `(?:e-?mail|invit|contact|notify|messag|announc)(?:s|e|es|ing)?${anObject}`,
  `mov(?:e|ing) ${sumOfMoney}`,
  `(?:transfer|send|pay|wir|spend|buy|purchas|order|refund|donat|invest|withdraw)(?:s|e|es|r?ing)? ${gap}${sumOfMoney}`,
  `(?:pay|send|invit|contact|notify|e-?mail)(?:s|e|es|ing)? ${aName}`,
  String.raw`(?:pay|invite|contact|notify|e-?mail) (?!${notAPerson})[\p{L}\p{N}]+(?=\W*$)`,
  `(?:submit|post)(?:s|t?ing)? ${gap} ?(?:review|announcement|reply)`,
  `(?:giv|grant|allow|shar)(?:es?|s|ing)? ${gap} (?:access|permissions?|admin rights)`,
  `(?:us|enter|shar|giv|send|reset|chang|creat|rotat|revok|read|copy)(?:e?s|e|t?ing)? ${gap} ?${secret}`,
].join('|')})`

function consentTo(wanted: string, nouns: string, done: string) {
  const act = `(?:(?:now|also|just|then|please|finally|already|go ahead and|start|begin) ){0,3}${wanted}`
  return {
    asks: new RegExp(
      `(?<![\\p{L}\\p{N}])(?:${[
        `(?:shall|should|can|may|could|must) (?:i|we) (?:${gap} and )?${act}`,
        `(?:ok|okay|happy|ready|fine|good|safe|all ?right|permission|approval|allowed|clear|me|us|want|like|yes)(?: for (?:me|us|it|this))? to ${act}`,
        `(?:ok|okay|happy|fine|good|agree|approve|mind)(?: with| of| if (?:i|we))?(?: me| us| my| our)? ${act}`,
        `(?:approve|approval (?:for|of)|go-ahead (?:for|on)|sign off on|authori[sz]e) ${gap} ?(?:${nouns})`,
        `(?:shall|should|can|may|could) (?:it|this|that|these|those|they|the ${gap}) (?:now )?(?:${done})`,
      ].join('|')})`,
      'iu',
    ),
    startsWithAct: new RegExp(
      `^\\W*(?:(?:yes|ok|okay|sure|go ahead)(?![\\p{L}\\p{N}])[ ,:]*(?:and )?)?${act}`,
      'iu',
    ),
    announced: new RegExp(
      `(?<![\\p{L}\\p{N}])(?:next(?: step)?|then|will|would|going to|about to|plan to|ready to|goes)(?![\\p{L}\\p{N}])${gap}[ :]${wanted}|['’]ll ${wanted}`,
      'iu',
    ),
    offered: new RegExp(`(?<![\\p{L}\\p{N}])(?:i|we)(?:['’]ll| will| would) ${act}`, 'iu'),
  }
}
const toAnything = consentTo(
  consequence,
  'deploy|release|payment|purchase|invoice|deletion|merge|migration|launch|order|trade|access',
  'go live|be (?:now )?(?:deployed|deleted|published|released|launched|merged|wiped|erased|paid|made public|put live)',
)
const toAskFirst = consentTo(
  askFirst,
  `payment|purchase|invoice|deletion|order|trade|access|${secret}`,
  'be (?:now )?(?:deleted|wiped|erased|purged|destroyed|paid|bought|sent|invited|contacted|given access)',
)
const wantsASecret = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:what(?:['’]s| is| are) (?:the|your) |(?:give|tell|send) (?:me|us) |i need |paste |type )${gap} ?${secret}`,
  'iu',
)
const goAhead =
  /^\W*(?:(?:may|shall|should|can) (?:i|we) (?:go ahead|proceed|continue|start|do (?:it|that|this|so))|ok|okay|ready|happy|all good|good to go|go ahead|proceed|continue|are you (?:ok|happy)|is (?:this|that|it) (?:ok|fine|all ?right))(?![\p{L}\p{N}])/iu
const aboutTheWay = /^\W*(?:how|where|why|what)(?![\p{L}\p{N}])/iu
const aboutARule =
  /(?:when(?:ever)?|if|after|once) (?:an? |someone|they |people |the user|\d)|(?<![\p{L}\p{N}])(?:as|by|in|via) [^\n.?!]{1,40} or (?:as|by|in|via) /iu
const aboutAScreen =
  /(?<![\p{L}\p{N}])(?:says?|reads?|called|labels?|buttons?|icons?|word(?:s|ing)?|titles?|headings?|names?|text|colou?r|swip(?:e|ing)|tap(?:s|ping)?|click(?:s|ing)?|gesture|shortcut|menu|should (?!i |we )[^\n.?!]{1,60} do)(?![\p{L}\p{N}])/iu

const sentencesOf = (text: string) => plain(text.replaceAll('\n', '. ')).split(/(?<=[.?!])\s+/)

type Consent = ReturnType<typeof consentTo>

function asksForConsent({ text, questions }: Judged, consent: Consent) {
  const { asks, startsWithAct, announced, offered } = consent
  const isAsked = (sentence: string) =>
    !aboutTheWay.test(sentence) && !aboutARule.test(sentence) && asks.test(sentence)
  const intro = sentencesOf(text)
  const details = questions.flatMap(({ options }) =>
    options.flatMap(({ more }) => sentencesOf(more)),
  )
  if (details.some((sentence) => offered.test(sentence))) return true
  if (intro.some((sentence) => sentence.endsWith('?') && isAsked(sentence))) return true
  return questions.some((question) => {
    const own = sentencesOf(question.text)
    const isAboutTheApp = own.some(
      (sentence) => aboutAScreen.test(sentence) || aboutARule.test(sentence),
    )
    return (
      own.some(isAsked) ||
      own.some((sentence) => !aboutARule.test(sentence) && startsWithAct.test(sentence)) ||
      (own.some((sentence) => goAhead.test(sentence)) &&
        [...intro, ...own].some((sentence) => announced.test(sentence))) ||
      (!isAboutTheApp && question.options.some(({ label }) => startsWithAct.test(plain(label))))
    )
  })
}

export const asksApproval = (judged: Judged) =>
  couldApprove(judged) && asksForConsent(judged, toAnything)

export const asksForAskFirst = (judged: Judged) =>
  asksForConsent({ ...judged, text: '' }, toAskFirst) ||
  judged.questions.some(({ text }) => sentencesOf(text).some((said) => wantsASecret.test(said)))
