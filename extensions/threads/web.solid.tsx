import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { MessagesSquare, X } from '@lucide/solid'
import { createMemo, createSignal, Show, useContext } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  closePanel,
  Composer,
  ComposerRedirect,
  ConversationScope,
  column,
  ConversationTranscript,
  defineWebExtension,
  events,
  getState,
  provide,
  renderEntry,
  ScopedConversation,
  showSurface,
  switchConversation,
  TranscriptMark,
  TranscriptMarks,
  useConversationSummary,
  useDoc,
  useTranscript,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import type { ComposerTarget } from '@/sdk/solid'
import { AnchorScope, RepliesDivider, ThreadAnchor } from './anchor.solid.tsx'
import { StartEntry } from './entries.shared.ts'
import { featureAccent } from '../../lib/conversation-ref.web.ts'
import { FeatureTag, useConcluded } from '../conversations/ui.solid.tsx'
import { ThreadDoc } from '../conversations/refs.ts'
import type { Item } from '../inbox/refs.ts'
import { TodoActions } from '../inbox/ui.solid.tsx'
import { StandingAction } from '../subagents/refs.ts'
import { handoffOf } from '../lineage/ui.solid.tsx'
import { ThreadStartCard } from '../messages/ui.solid.tsx'
import { UnderRow, Unlisted } from '../sidebar/ui.solid.tsx'
import { StartAction } from './refs.ts'
import { NoteRow } from './note.solid.tsx'
import { RepliesMark, SidebarThreads, ThreadedMessage } from './rows.solid.tsx'
import {
  PANEL,
  threadIds,
  useInlineThreadHosts,
  useThreadFeature,
  useThreadsByEntry,
  useOpenThread,
} from './state.solid.tsx'

const isStandingAgent = (label: string | undefined) => label === 'agent'

function CreateThread() {
  const { shown, open } = useOpenThread()
  const summary = useConversationSummary(shown)
  const scoped = useContext(ConversationScope) !== null
  return (
    <Show when={!scoped && isStandingAgent(summary()?.label)}>
      <Button
        aria-label="Create a thread"
        title="Create a thread"
        type="button"
        variant="ghost"
        size={null}
        class="size-7 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
        onClick={() => open(shown()!, { at: 'latest' })}
      >
        <MessagesSquare aria-hidden="true" class="size-3.5" />
      </Button>
    </Show>
  )
}

function ThreadAction(props: { entry: EntryRecord; text: string }) {
  const { open } = useOpenThread()
  const summary = useConversationSummary(() => props.entry.conversationId)
  const byEntry = useThreadsByEntry(() => props.entry.conversationId)
  const existing = () => byEntry().get(props.entry.id)?.[0]
  const docked = useContext(ConversationScope) !== null || useContext(AnchorScope) !== null
  return (
    <Show
      when={!docked && props.entry.kind !== 'threads.note' && isStandingAgent(summary()?.label)}
    >
      <Button
        aria-label={`Thread on message #${props.entry.id}`}
        class="h-auto rounded p-0.5 font-normal hover:text-foreground [&_svg]:size-3"
        data-thread-action={props.entry.id}
        onClick={() =>
          open(
            props.entry.conversationId,
            existing() ? { thread: existing()!.id } : { at: props.entry.id },
          )
        }
        size={null}
        title={existing() ? 'Open its thread' : 'Reply in a thread forked here'}
        variant={null}
      >
        <MessagesSquare />
      </Button>
    </Show>
  )
}

function TodoThreadAction(props: {
  item: Item
  prompt: string
  run: (action: Promise<unknown>) => Promise<unknown>
}) {
  const { open } = useOpenThread()
  const [busy, setBusy] = createSignal(false)
  const start = async (source: string, text: string) => {
    if (busy()) return
    setBusy(true)
    try {
      const id = await api.action(StandingAction, { name: 'ultimate' })
      const { id: thread } = await writingAs(source, () =>
        api.action(StartAction, { source: id, text }),
      )
      writingAs(source, () => {
        showSurface('agent')
        switchConversation(id)
        open(id, { thread })
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button
      aria-label={`${props.item.owner === 'user' ? 'Ask @ultimate to help with' : 'Have @ultimate work on'} #${props.item.id} in a thread`}
      class="text-muted-foreground"
      disabled={busy()}
      onClick={(_, details) => props.run(start(details.source, props.prompt))}
      size="sm"
      variant="ghost"
    >
      <MessagesSquare class="size-3.5" />
      {props.item.owner === 'user' ? 'Ask in a thread' : 'Work in a thread'}
    </Button>
  )
}

function ThreadPanel() {
  const { shown, current, open, close } = useOpenThread()
  return (
    <section aria-label="Thread" class="flex h-full min-h-0 flex-col bg-background">
      <Show
        when={current()}
        keyed
        fallback={
          <p class="p-4 text-[0.8125rem] text-muted-foreground">
            Use Thread on a message to start a separate conversation.
          </p>
        }
      >
        {(item) => (
          <Show
            when={'thread' in item ? item.thread : undefined}
            keyed
            fallback={
              <DraftThread
                at={'at' in item && item.at !== 'latest' ? item.at : undefined}
                onCancel={() => close(shown()!)}
                onStarted={(id) => open(shown()!, { thread: id })}
                source={shown()!}
              />
            }
          >
            {(id) => (
              <ScopedConversation id={id}>
                <PanelHeader
                  onClose={closePanel}
                  source={shown()!}
                  thread={id}
                  title={<ThreadTitle id={id} />}
                />
                <ConversationTranscript dock />
                <Composer dock />
              </ScopedConversation>
            )}
          </Show>
        )}
      </Show>
    </section>
  )
}

function ThreadTitle(props: { id: ConversationId }) {
  const summary = useConversationSummary(() => props.id)
  return <>{summary()?.title ?? 'Thread'}</>
}

function PanelHeader(props: {
  source: ConversationId
  thread?: ConversationId
  title: string | ReturnType<typeof ThreadTitle>
  onClose: () => void
}) {
  const featureOf = useThreadFeature()
  const concluded = useConcluded()
  const feature = () => (props.thread !== undefined ? featureOf(props.thread) : undefined)
  const accent = () => (feature() ? featureAccent(feature()!) : undefined)
  const closed = () => props.thread !== undefined && concluded().includes(props.thread)
  return (
    <header
      class="flex h-10 min-w-0 shrink-0 items-center gap-2 border-b border-border/60 pr-1 pl-3"
      data-feature={feature()}
      data-thread-header={props.thread ?? 'draft'}
    >
      <MessagesSquare
        aria-hidden="true"
        class={cn('size-3.5 shrink-0', accent()?.text ?? 'text-brand', closed() && 'opacity-60')}
      />
      <Show when={feature()}>
        {(tag) => (
          <FeatureTag
            class={cn('max-w-[40%] shrink-0', closed() && 'opacity-60')}
            feature={tag()}
          />
        )}
      </Show>
      <span class="min-w-0 truncate text-[0.8125rem] font-semibold" data-thread-title>
        {props.title}
      </span>
      <Button
        aria-label={`Open source conversation #${props.source}`}
        class="h-auto shrink-0 p-0 font-mono text-[0.6875rem] font-normal text-muted-foreground hover:text-foreground"
        onClick={() => {
          showSurface('agent')
          switchConversation(props.source)
        }}
        size={null}
        title={`Open #${props.source}`}
        variant={null}
      >
        of #{props.source}
      </Button>
      <Button
        aria-label={props.thread ? `Hide thread #${props.thread}` : 'Discard new thread'}
        class="ml-auto size-7 shrink-0 text-muted-foreground"
        onClick={() => props.onClose()}
        size="icon"
        title={
          props.thread
            ? 'Hide this panel; a running answer carries on'
            : 'Discard: nothing was sent'
        }
        variant="ghost"
      >
        <X class="size-3.5" />
      </Button>
    </header>
  )
}

function DraftThread(props: {
  source: ConversationId
  at?: EntryId
  onStarted: (id: ConversationId) => void
  onCancel: () => void
}) {
  const target = createMemo((): ComposerTarget => ({
    placeholder: 'Reply in a thread…',
    name: props.at === undefined ? 'a new thread' : `the new thread on message #${props.at}`,
    draft: `thread:${props.source}:${props.at ?? 'latest'}`,
    images: true,
    send: async (text, images) => {
      const who = writerNow()
      const started = props.onStarted
      const { id } = await api.action(StartAction, {
        source: props.source,
        at: props.at,
        text,
        images: [...images],
      })
      writingAs(who, () => started(id))
    },
  }))
  return (
    <ScopedConversation id={props.source}>
      <PanelHeader onClose={props.onCancel} source={props.source} title="New thread" />
      <div class="min-h-0 flex-1 overflow-y-auto md:[scrollbar-gutter:stable_both-edges]">
        <div class={cn(column(true), 'flex flex-col gap-3 pt-6 pb-10')} data-thread-draft>
          <Show when={props.at}>
            {(at) => (
              <>
                <ThreadAnchor id={at()} source={props.source} />
                <RepliesDivider count={0} />
              </>
            )}
          </Show>
          <p
            class="font-mono text-[0.6875rem] text-muted-foreground/70"
            data-thread-draft-status
            title={
              props.at === undefined
                ? 'Includes history through the last completed reply'
                : `Forks #${props.source} after message #${props.at}`
            }
          >
            Send to start a thread with the history of #{props.source}.
          </p>
        </div>
      </div>
      <ComposerRedirect value={target}>
        <Composer dock />
      </ComposerRedirect>
    </ScopedConversation>
  )
}

function useThreadStart(entry: () => EntryRecord) {
  const transcript = useTranscript()
  const thread = useDoc(ThreadDoc)
  return createMemo(() => {
    const found = handoffOf(transcript(), entry().conversationId, true)
    const reset = found?.reset.data as { source?: ConversationId; at?: EntryId } | undefined
    const source = thread()?.source ?? reset?.source
    if (!found || source === undefined) return undefined
    return {
      handoff: found,
      source,
      at: thread()?.at ?? reset?.at,
      summary: thread()?.summary,
    }
  })
}

function useReplyCount(thread: () => ConversationId) {
  const transcript = useTranscript()
  return createMemo(
    () =>
      transcript().filter((entry) => {
        if (entry.conversationId !== thread()) return false
        const message = entry.model?.[0]
        if (entry.kind === 'pi.user') return true
        return (
          entry.kind === 'pi.assistant' &&
          message?.role === 'assistant' &&
          message.stopReason !== 'toolUse'
        )
      }).length,
  )
}

const ThreadStart = renderEntry(StartEntry, function ThreadStartRow(props) {
  const anchor = () => props.entry.data.replyTo
  const start = useThreadStart(() => props.entry)
  const replies = useReplyCount(() => props.entry.conversationId)
  const featureOf = useThreadFeature()
  const feature = () => featureOf(props.entry.conversationId)
  const context = () => (
    <Show when={start()?.handoff.reset.id === props.entry.id && start()}>
      {(found) => (
        <ThreadStartCard
          handoff={found().handoff}
          onOpenSource={() => {
            const { source, at } = found()
            const entry = anchor() ?? at
            if (entry !== undefined) events.emit('messages:open', { conversation: source, entry })
            showSurface('agent')
            switchConversation(source)
          }}
          source={found().source}
          summary={found().summary}
        />
      )}
    </Show>
  )
  return (
    <Show when={anchor()} fallback={context()}>
      {(id) => (
        <div class="flex min-w-0 flex-col gap-3" data-thread-head={props.entry.conversationId}>
          {context()}
          <ThreadAnchor feature={feature()} id={id()} source={props.entry.data.source} />
          <RepliesDivider count={replies()} feature={feature()} />
        </div>
      )}
    </Show>
  )
})

export default defineWebExtension({
  slots: { 'composer.toolbar': CreateThread },
  messageActions: [ThreadAction],
  entries: {
    'threads.note': NoteRow,
    'threads.start': ThreadStart,
    'pi.user': ThreadedMessage,
    'pi.assistant': ThreadedMessage,
  },
  panels: [
    {
      id: PANEL,
      title: 'Thread',
      icon: MessagesSquare,
      component: ThreadPanel,
      tab: false,
      when: (conversation) =>
        isStandingAgent(conversation.label) ||
        getState().conversations.some(
          (item) => item.label === 'thread' && item.forkOf?.conversationId === conversation.id,
        ),
    },
  ],
  provides: [
    provide(Unlisted, threadIds),
    provide(TranscriptMarks, (source) => {
      const byEntry = useThreadsByEntry(source)
      const hosts = useInlineThreadHosts()
      return createMemo(() => [...byEntry().keys()].filter((entry) => !hosts().has(entry)))
    }),
    provide(TranscriptMark, RepliesMark),
    provide(UnderRow, SidebarThreads),
    provide(TodoActions, TodoThreadAction),
  ],
})
