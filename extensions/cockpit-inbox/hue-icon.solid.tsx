import {
  ArrowRightLeft,
  Bookmark,
  Check,
  CircleAlert,
  CircleCheck,
  CircleDot,
  CircleMinus,
  Clock,
  Coins,
  Contrast,
  Hourglass,
  Image,
  Layers,
  MessageCircle,
  OctagonX,
  Pencil,
  SearchCheck,
  ShieldAlert,
  Split,
  TextCursorInput,
  Trash2,
  TriangleAlert,
  UserCheck,
  X,
} from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { Show } from 'solid-js'
import { factLook } from './looks.shared.ts'
import type { IconName } from './looks.shared.ts'

const drawn: Record<IconName, typeof Check> = {
  'arrow-right-left': ArrowRightLeft,
  bookmark: Bookmark,
  check: Check,
  'circle-alert': CircleAlert,
  'circle-check': CircleCheck,
  'circle-dot': CircleDot,
  'circle-minus': CircleMinus,
  clock: Clock,
  coins: Coins,
  contrast: Contrast,
  hourglass: Hourglass,
  image: Image,
  layers: Layers,
  'message-circle': MessageCircle,
  'octagon-x': OctagonX,
  pencil: Pencil,
  'search-check': SearchCheck,
  'shield-alert': ShieldAlert,
  split: Split,
  'text-cursor-input': TextCursorInput,
  'trash-2': Trash2,
  'triangle-alert': TriangleAlert,
  'user-check': UserCheck,
  x: X,
}

export const HueIcon = (props: { icon: IconName; class?: string; strokeWidth?: number }) => (
  <Dynamic
    aria-hidden="true"
    class={props.class}
    component={drawn[props.icon]}
    stroke-width={props.strokeWidth ?? 1.5}
  />
)

export const FactMark = (props: { label: string }) => (
  <Show
    when={factLook(props.label)}
    fallback={
      <span aria-hidden="true" class="mx-[7px] my-2 size-1.5 rounded-full bg-muted-foreground" />
    }
  >
    {(look) => (
      <span class="mt-0.5 text-(--hue)" data-hue={look().hue}>
        <HueIcon class="size-[19px]" icon={look().icon} />
      </span>
    )}
  </Show>
)
