import type { JSX } from '@solidjs/web'

export const Section = (props: { title: string; children: JSX.Element }) => (
  <section class="mt-5 first:mt-1">
    <h2 class="mb-1 text-[0.8125rem] font-semibold">{props.title}</h2>
    {props.children}
  </section>
)
