import { createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { api, errorMessage, ROOT } from '@/sdk/solid'
import { Choice } from './choice.solid.tsx'
import { SaveAgentAction } from './refs.ts'
import type { ModelChoice, Setting } from './refs.ts'
import { Sheet } from './sheet.solid.tsx'
import { effortWords } from './words.shared.ts'

const nothing = 'default'
const usual = 'high'

export function AgentSheet(props: {
  agent: string
  setting: Setting
  models: ModelChoice[]
  place: string
  refresh: () => Promise<unknown>
  onResult: (words: string) => void
  close: () => void
}) {
  const [pickedModel, setPickedModel] = createSignal<string>()
  const [pickedEffort, setPickedEffort] = createSignal<string | null>()
  const [saving, setSaving] = createSignal(false)
  const [problem, setProblem] = createSignal<string>()
  const model = () => pickedModel() ?? props.setting.model
  const choice = () => props.models.find(({ ref }) => ref === model())
  const effort = () => {
    const wanted = pickedEffort()
    return wanted === undefined ? props.setting.effort : wanted
  }
  const efforts = () => [
    ...(props.setting.effort === null ? [{ value: nothing, name: effortWords(null) }] : []),
    ...(choice()?.efforts ?? []).map((value) => ({ value, name: effortWords(value) })),
  ]
  const chooseModel = (ref: string) => {
    setProblem(undefined)
    setPickedModel(ref)
    const levels = props.models.find((each) => each.ref === ref)?.efforts ?? []
    const now = effort()
    if (now !== null && !levels.includes(now))
      setPickedEffort(levels.includes(usual) ? usual : (levels.at(-1) ?? null))
  }
  const chooseEffort = (value: string) => {
    setProblem(undefined)
    setPickedEffort(value === nothing ? null : value)
  }
  const isChanged = () => model() !== props.setting.model || effort() !== props.setting.effort
  const others = () => [
    ...props.setting.agents.filter(({ name }) => name !== props.agent).map(({ name }) => name),
    ...props.setting.features,
  ]
  const ownEfforts = () => props.setting.agents.filter(({ ownEffort }) => ownEffort)
  const leave = () => {
    if (!saving()) props.close()
  }
  const save = async () => {
    const ref = model()
    if (ref === null) return
    const { agent, close, onResult, refresh } = props
    const fail = (reason: string) => {
      setProblem(reason)
      onResult(`${agent}: ${reason}`)
    }
    setSaving(true)
    setProblem(undefined)
    try {
      const result = await api.action(
        SaveAgentAction,
        {
          place: props.place,
          setting: props.setting.id,
          revision: props.setting.revision,
          model: ref,
          effort: effort(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        { conversationId: ROOT },
      )
      if (result.state !== 'saved') fail(result.reason)
      await refresh()
      if (result.state === 'saved') {
        close()
        onResult(`${agent}: saved`)
      }
    } catch (error) {
      fail(`${errorMessage(error)} Check what is set before you save again.`)
      await refresh()
    } finally {
      setSaving(false)
    }
  }
  return (
    <Sheet
      leave={leave}
      title={props.agent}
      description={
        <Show
          when={props.setting.locked}
          fallback={
            <>
              <Show when={others().length}>
                <span class="block">Also changes: {others().join(', ')}.</span>
              </Show>
              <Show
                when={props.setting.alone}
                fallback={<span class="block">Open chats that use it change too.</span>}
              >
                <span class="block">Set on its own. New runs use it.</span>
              </Show>
            </>
          }
        >
          {(reason) => reason()}
        </Show>
      }
    >
      <Form class="mt-4">
        <Show
          when={!props.setting.locked}
          fallback={
            <p>
              {props.setting.modelName} · {effortWords(props.setting.effort)}
            </p>
          }
        >
          <div class="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
            <span>Model</span>
            <Choice
              disabled={saving() || !props.models.length}
              label="Model"
              onChoose={chooseModel}
              options={props.models.map(({ ref, name }) => ({ value: ref, name }))}
              shown={choice()?.name ?? props.setting.modelName}
              value={model() ?? ''}
            />
            <span>Effort</span>
            <Choice
              disabled={saving() || !choice()}
              label="Effort"
              onChoose={chooseEffort}
              options={efforts()}
              shown={effortWords(effort())}
              value={effort() ?? nothing}
            />
          </div>
          <Show when={ownEfforts().length}>
            <p class="mt-2 text-muted-foreground">
              {ownEfforts()
                .map(
                  ({ name, effort: own }) => `${name} keeps its own effort, ${effortWords(own)}.`,
                )
                .join(' ')}
            </p>
          </Show>
          <Show when={!props.models.length}>
            <p class="mt-2 text-muted-foreground">This project can use no other model now.</p>
          </Show>
        </Show>
        <Show when={problem()}>
          {(text) => (
            <p class="mt-3 text-error" role="alert">
              {text()}
            </p>
          )}
        </Show>
        <div class="mt-5 flex justify-end gap-2">
          <Button
            class="text-[13px] max-md:h-11 max-md:flex-1"
            disabled={saving()}
            onClick={leave}
            variant="outline"
          >
            {props.setting.locked ? 'Close' : 'Cancel'}
          </Button>
          <Show when={!props.setting.locked}>
            <Button
              class="text-[13px] max-md:h-11 max-md:flex-1"
              disabled={saving() || !choice() || !isChanged()}
              onClick={() => void save()}
              type="submit"
            >
              {saving() ? 'Saving…' : 'Save'}
            </Button>
          </Show>
        </div>
      </Form>
    </Sheet>
  )
}
