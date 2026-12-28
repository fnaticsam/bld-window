import type { JSX } from '@solidjs/web'

type IconProps = { class?: string; 'stroke-width'?: number }

function Svg(props: IconProps & { children: JSX.Element }) {
  return (
    <svg
      aria-hidden="true"
      class={props.class}
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width={props['stroke-width']}
      viewBox="0 0 24 24"
    >
      {props.children}
    </svg>
  )
}

export function AgentsIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 10.5v3" />
      <circle cx="15" cy="12" r="2.25" />
    </Svg>
  )
}

export function InboxIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect height="14" rx="5" width="19" x="2.5" y="5" />
      <path d="m7 10 3.6 2.7a2.3 2.3 0 0 0 2.8 0L17 10" />
    </Svg>
  )
}

export function PlansIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="18.5" cy="18" r="2.5" />
      <path d="M3 6h12a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h7" />
    </Svg>
  )
}
