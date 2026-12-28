// Apache License — Copyright 2023 Vercel, Inc. Modified from Vercel's original by Ultimate and bld.
import { dynamic } from '@solidjs/web'
import type { JSX } from '@solidjs/web'
import { cn } from 'cn'
import type { Component } from 'solid-js'

export interface ShimmerProps {
  children: string
  as?: keyof JSX.IntrinsicElements | Component<JSX.IntrinsicElements['span']>
  class?: string
  spread?: number
}

export function Shimmer(props: ShimmerProps) {
  const Tag = dynamic(() => props.as ?? 'span')
  return (
    <Tag
      class={cn(
        'inline-block text-muted-foreground max-md:animate-pulse-dot',
        'md:animate-shimmer md:bg-(image:--shimmer) md:bg-size-[250%_100%,auto] md:bg-clip-text md:text-transparent md:[background-repeat:no-repeat,padding-box]',
        props.class,
      )}
      style={{
        '--spread': `${props.children.length * (props.spread ?? 2)}px`,
        '--shimmer':
          'linear-gradient(90deg, #0000 calc(50% - var(--spread)), var(--color-foreground), #0000 calc(50% + var(--spread))), linear-gradient(var(--color-muted-foreground), var(--color-muted-foreground))',
      }}
    >
      {props.children}
    </Tag>
  )
}
