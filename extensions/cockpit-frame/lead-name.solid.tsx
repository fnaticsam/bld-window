import { createRoot, createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { api, errorMessage, keepLast, ROOT, useAction } from '@/sdk/solid'
import { NameLeadAction, PlacesAction } from '../cockpit/refs.ts'

const usePlaces = () => useAction(PlacesAction, null, { conversation: ROOT, onError: keepLast })
const [saved, setSaved] = createRoot(() => createSignal<string>())

export function LeadNameSummary() {
  const { data } = usePlaces()
  return <Show when={saved() ?? data()?.leadName}>{(name) => <>{name()}</>}</Show>
}

export function LeadName() {
  const places = usePlaces()
  const [typed, setTyped] = createSignal<string>()
  const [saving, setSaving] = createSignal(false)
  const [problem, setProblem] = createSignal<string>()
  const current = () => places.data()?.leadName ?? ''
  const value = () => typed() ?? current()
  const save = async () => {
    setSaving(true)
    setProblem(undefined)
    try {
      const { leadName } = await api.action(
        NameLeadAction,
        { name: value() },
        { conversationId: ROOT },
      )
      setSaved(leadName)
      await places.refetch()
      setTyped(undefined)
    } catch (error) {
      setProblem(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Form class="px-3 text-[13px] leading-[1.45]">
      <p class="mb-2 text-muted-foreground">
        The agent that runs a whole project, above its lanes.
      </p>
      <div class="flex items-center gap-2">
        <Input
          aria-invalid={problem() ? 'true' : undefined}
          aria-label="Name of the lead agent"
          class="h-8 flex-1 font-sans text-[13px] max-md:h-11 max-md:text-base"
          maxlength={24}
          onValueChange={setTyped}
          placeholder="Ultimate"
          value={value()}
        />
        <Button
          class="max-md:h-11"
          disabled={saving() || typed() === undefined}
          onClick={save}
          size="sm"
          type="submit"
        >
          Save
        </Button>
      </div>
      <Show when={problem()}>
        {(text) => (
          <p class="mt-2 text-error" role="alert">
            {text()}
          </p>
        )}
      </Show>
    </Form>
  )
}
