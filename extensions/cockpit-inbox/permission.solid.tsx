import { createMemo, createSignal, createUniqueId, For, onSettled, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { TriangleAlert } from '@lucide/solid'
import { cn, formatTime, keepLast, ROOT, useAction, useNow } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import { Textarea } from '@/components/ui/input.solid.tsx'
import { shownLane } from '../../lib/lane-name.shared.ts'
import { PermissionEndingAction } from '../cockpit-lane/refs.ts'
import type { Permission, PermissionEnding } from '../cockpit-lane/refs.ts'
import { permissionIn } from './permission.shared.ts'
import {
  answerPermission,
  checkPermission,
  givenTo,
  isOver,
  typeWords,
  wordsFor,
} from './permission.web.ts'
import type { Given } from './permission.web.ts'
import { usePressGuard } from './press-guard.web.ts'
import { CannotAnswer, HostOff, questionBox, titleSize } from './question-parts.solid.tsx'
import type { Ask } from './refs.ts'

const mostWords = 2000
const onceMoreMs = 5000

type Tone = 'add' | 'del' | undefined
type Field = Permission['fields'][number]

const tones: Record<string, Tone> = { old_string: 'del', new_string: 'add', content: 'add' }
const signs = { add: '+', del: '−' }
const inks = { add: 'bg-diff-add/10 text-diff-add', del: 'bg-diff-del/10 text-diff-del' }
const longText = ['command', ...Object.keys(tones)]

const plainNames: Record<string, string> = {
  old_string: 'before',
  new_string: 'after',
  content: 'whole new file',
  file_path: 'file',
  screen: 'on its screen',
}
const nameOf = ({ name }: Field) => plainNames[name] ?? name

const isBlock = ({ name, text }: Field) =>
  longText.includes(name) || text.includes('\n') || text.length > 120

const linesOf = (text: string) => text.replace(/\n$/, '').split('\n')
const countOf = (text: string) => {
  const { length } = linesOf(text)
  return `${length} ${length === 1 ? 'line' : 'lines'}`
}

function Block(props: { field: Field; named: boolean }) {
  const [scrolls, setScrolls] = createSignal(false)
  let box: HTMLElement | undefined
  onSettled(() => {
    const measure = () => setScrolls(box!.scrollHeight > box!.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box!)
    return () => observer.disconnect()
  })
  const tone = () => tones[props.field.name]
  return (
    <div class="mt-2.5">
      <Show when={props.named}>
        <div class="mb-1 text-[12px] text-muted-foreground">{nameOf(props.field)}</div>
      </Show>
      <section
        aria-label={nameOf(props.field)}
        class="max-h-[clamp(8rem,calc(100dvh-31.5rem),34dvh)] overflow-y-auto overscroll-contain rounded-[10px] border border-input bg-terminal py-2 font-mono text-[12px] leading-[1.6]"
        ref={(element) => (box = element)}
      >
        <For each={linesOf(props.field.text)} keyed={false}>
          {(line) => (
            <div
              class={cn(
                'px-3 whitespace-pre-wrap wrap-anywhere',
                tone() && 'pl-7 -indent-4',
                tone() && inks[tone()!],
              )}
            >
              <Show when={tone()}>
                {(kind) => (
                  <span class="inline-block w-4 indent-0 select-none">{signs[kind()]}</span>
                )}
              </Show>
              {line() || ' '}
            </div>
          )}
        </For>
      </section>
      <Show when={scrolls() || linesOf(props.field.text).length > 1}>
        <p class="mt-1 text-[12px] text-muted-foreground tabular-nums">
          {countOf(props.field.text)}
          {scrolls() ? '. Scroll to read all of it.' : ''}
        </p>
      </Show>
    </div>
  )
}

function Request(props: { permission: Permission }) {
  const fields = () => props.permission.fields
  const blocks = () => fields().filter(isBlock)
  const rows = () => [
    ...fields().filter((field) => !isBlock(field)),
    ...(props.permission.folder ? [{ name: 'folder', text: props.permission.folder }] : []),
  ]
  return (
    <>
      <Show
        when={props.permission.warning}
        fallback={
          <Show when={!props.permission.warningKnown}>
            <p
              class={['mt-1.5', props.permission.codex ? 'text-muted-foreground' : 'text-warning']}
            >
              {fields()[0]?.name === 'screen'
                ? 'This is a copy of its screen, so part of it may be missing.'
                : props.permission.codex
                  ? 'Press any key in the Codex terminal to answer there instead.'
                  : 'Claude Code may show a warning of its own in the terminal. It is not shown here.'}
            </p>
          </Show>
        }
      >
        {(warning) => (
          <p class="mt-1.5 wrap-anywhere whitespace-pre-wrap text-warning">{warning()}</p>
        )}
      </Show>
      <For each={blocks()} keyed={false}>
        {(field) => <Block field={field()} named={field().name !== 'command'} />}
      </For>
      <dl class="mt-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[12px]">
        <For each={rows()} keyed={false}>
          {(row) => (
            <>
              <dt class="text-muted-foreground">{nameOf(row())}</dt>
              <dd class="wrap-anywhere whitespace-pre-wrap">{row().text}</dd>
            </>
          )}
        </For>
      </dl>
      <Show when={props.permission.ourWarning}>
        {(warning) => (
          <p class="mt-3 flex gap-2 rounded-[10px] border border-error/40 bg-error/10 px-3 py-2 text-error">
            <TriangleAlert aria-hidden="true" class="mt-px size-4 shrink-0" />
            <span class="min-w-0 wrap-anywhere">
              <b class="font-semibold">{warning()}</b>
              <span class="block text-[12px]">Spotted by the cockpit, not by Claude Code.</span>
            </span>
          </p>
        )}
      </Show>
    </>
  )
}

const clock = (ms: number) => {
  const seconds = Math.ceil(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const titleOf = (ask: Ask) => ask.questions[0].question

export function PermissionCard(props: {
  ask: Ask
  beside?: string[]
  inChat?: boolean
  header: JSX.Element
  refresh: () => Promise<unknown>
}) {
  const whyNot = createUniqueId()
  const permission = () => props.ask.permission!
  const isOff = () => props.ask.offSince !== undefined
  const qid = () => props.ask.qid
  const now = useNow(1000, () => permission().refusedAt !== null)
  const left = () => {
    const at = permission().refusedAt
    return at === null ? undefined : at - now()
  }
  const isLate = () => (left() ?? 1) <= 0
  const mine = () => givenTo(qid())
  const isSending = () => mine()?.state === 'sending'
  const isLocked = () => isSending() || mine()?.state === 'unknown' || isLate()
  const takesAnswer = () => !permission().onlyThere && !isOff()
  const hasWords = () => !!wordsFor(qid()).trim()
  const shown = createMemo(() =>
    JSON.stringify([
      props.ask.revision,
      titleOf(props.ask),
      { ...permission(), refusedAt: null },
      props.beside,
      takesAnswer() && !isLocked(),
    ]),
  )
  const mayPress = usePressGuard(shown)
  const press = (event: MouseEvent, answer: 'yes' | 'no') => {
    if (isLocked() || (answer === 'yes' && hasWords())) return
    if (!mayPress(event)) return
    void answerPermission(props.ask, answer, props.refresh)
  }
  const label = (answer: 'yes' | 'no', text: string) =>
    isSending() && mine()?.answer === answer ? 'Sending…' : text
  const button = 'h-11 min-w-0 flex-1 md:h-9 md:flex-none md:min-w-28'
  return (
    <section
      aria-label={`${titleOf(props.ask)} ${shownLane(props.ask)} on ${props.ask.host}`}
      class={cn('text-[13px] leading-[1.45]', props.inChat ? 'mt-1.5 mb-3' : questionBox)}
    >
      {props.header}
      <h3
        class={
          props.inChat
            ? 'text-[15px] leading-[1.35] font-semibold tracking-[-0.25px]'
            : cn(
                titleSize,
                'mt-4 font-[690] text-pretty wrap-anywhere outline-none @min-[820px]/pane:mt-6',
              )
        }
        tabindex={props.inChat ? undefined : '-1'}
      >
        {titleOf(props.ask)}
      </h3>
      <Show when={isOff()}>
        <div class="mt-2.5">
          <HostOff ask={props.ask} />
        </div>
      </Show>
      <Show when={isOff() ? undefined : permission().onlyThere}>
        {(why) => (
          <div class="mt-2.5">
            <CannotAnswer why={why()} />
          </div>
        )}
      </Show>
      <Show when={permission().helper}>
        {(helper) => (
          <p class="mt-0.5 text-[12px] wrap-anywhere text-muted-foreground">
            Asked by a helper: {helper()}
          </p>
        )}
      </Show>
      <Show when={left() !== undefined}>
        <p class="mt-0.5 text-[12px] text-muted-foreground tabular-nums" role="timer">
          {isLate()
            ? 'The two minutes are over. Looking at how it ended…'
            : `${clock(left()!)} left, then Claude Code refuses it.`}
        </p>
      </Show>
      <Request permission={permission()} />
      <Show when={takesAnswer()}>
        <Textarea
          aria-label="Reason for saying no, optional"
          autoResize
          class="mt-3 block max-h-40 min-h-10 resize-none rounded-[10px] bg-card px-3 py-[9px] text-[13px] leading-[1.45] max-md:min-h-11 max-md:text-[16px]"
          disabled={isLocked()}
          maxlength={mostWords}
          onValueChange={(text) => typeWords(qid(), text)}
          placeholder="If you say no, explain why (optional)"
          rows={1}
          spellcheck
          value={wordsFor(qid())}
        />
        <div class="mt-3 flex items-center gap-2.5 md:justify-end">
          <Button
            class={button}
            data-agent-confirm={`Say no to ${shownLane(props.ask)}`}
            disabled={isLocked()}
            onClick={(event) => press(event, 'no')}
            variant="outline"
          >
            {label('no', 'No')}
          </Button>
          <Button
            class={button}
            data-agent-confirm={`Let ${shownLane(props.ask)} do this once`}
            aria-describedby={whyNot}
            disabled={isLocked() || hasWords()}
            focusableWhenDisabled
            onClick={(event) => press(event, 'yes')}
            variant="outline"
          >
            {label('yes', 'Yes, once')}
          </Button>
        </div>
        <div
          class="mt-2 text-[12px] text-muted-foreground empty:hidden max-md:min-h-[18px] max-md:empty:block"
          id={whyNot}
        >
          <Show when={!isLocked() && hasWords()}>
            <p class="transition-opacity delay-200 starting:opacity-0">
              Your words go with No. Clear them to say yes.
            </p>
          </Show>
        </div>
      </Show>
      <Show when={mine()?.state === 'unknown'}>
        <p class="mt-2 flex items-center gap-1 text-warning" role="alert">
          Not confirmed. It may have counted.
          <Button
            class="min-h-7 px-1.5 text-[12px] text-brand max-md:min-h-11"
            onClick={() => checkPermission(mine()!, props.refresh)}
            size={null}
            variant="ghost"
          >
            Check
          </Button>
        </p>
      </Show>
      <Show when={mine()?.state === 'refused' ? (mine() as { reason: string }).reason : undefined}>
        {(reason) => (
          <p class="mt-2 wrap-anywhere text-error" role="alert">
            {reason()}
          </p>
        )}
      </Show>
    </section>
  )
}

const endings: Record<PermissionEnding, string> = {
  here: 'It was answered from here.',
  passed: 'Your answer was passed to Codex.',
  handedOver: 'Handed back to the Codex terminal. Answer there.',
  terminal: 'It was answered in the terminal.',
  refused: 'Claude Code refused it after 2 minutes.',
  gone: 'The session or helper ended before an answer.',
  unknown: 'It is no longer open. How it ended is not known.',
}

const record = 'my-[18px] block border-l-2 border-brand/35 py-0.5 pl-3.5 text-[13px] leading-[1.5]'

const firstLine = (ask: Ask) => {
  const { fields } = ask.permission!
  const main = fields.find(({ name }) => name === 'command' || name === 'file_path') ?? fields[0]
  return main ? linesOf(main.text.trim())[0] : ''
}

export const permissionWords = (ask: Ask) => ({ text: titleOf(ask), command: firstLine(ask) })

const About = (props: { ask: Ask | undefined }) => (
  <Show when={props.ask}>
    {(ask) => (
      <div class="truncate text-[12px] text-muted-foreground">
        {titleOf(ask())} <span class="font-mono">{firstLine(ask())}</span>
      </div>
    )}
  </Show>
)

function Answered(props: { given: Given }) {
  const ending = () => (props.given.state === 'ended' ? endings[props.given.ending] : undefined)
  return (
    <output class={record}>
      <About ask={props.given.ask} />
      <Show
        when={ending()}
        fallback={
          <>
            You said{' '}
            <b class="font-semibold">{props.given.answer === 'yes' ? 'Yes, once' : 'No'}</b>
            <Show when={props.given.words}>
              {(words) => (
                <blockquote class="mt-1 wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                  “{words()}”
                </blockquote>
              )}
            </Show>
            <div class="mt-1.5 text-[12px] text-muted-foreground tabular-nums">
              {props.given.ask.permission?.codex
                ? 'Your answer was passed to Codex.'
                : `Claude Code took it at ${formatTime(props.given.at)}`}
            </div>
          </>
        }
      >
        {(words) => (
          <>
            <b class="font-semibold">{words()}</b> Your answer did not count.
          </>
        )}
      </Show>
    </output>
  )
}

function Closed(props: { qid: string; ask: Ask | undefined }) {
  const { data, error } = useAction(
    PermissionEndingAction,
    () => ({ id: permissionIn(props.qid) }),
    {
      conversation: ROOT,
      onError: keepLast,
      every: (known) => (known?.ending === 'unknown' ? onceMoreMs : undefined),
    },
  )
  const ending = () => (error() ? 'unknown' : data()?.ending)
  const words = () => {
    const known = ending()
    if (!props.ask && (!known || known === 'unknown'))
      return 'This card is not in the list now. If something still waits, the list shows it.'
    return known ? endings[known] : 'It is no longer open.'
  }
  return (
    <output class={record}>
      <About ask={props.ask} />
      <b class="font-semibold">{words()}</b>
    </output>
  )
}

export function PermissionOver(props: { qid: string; ask: Ask | undefined }) {
  return (
    <Show
      when={isOver(props.qid) ? givenTo(props.qid) : undefined}
      fallback={<Closed ask={props.ask} qid={props.qid} />}
    >
      {(given) => <Answered given={given()} />}
    </Show>
  )
}
