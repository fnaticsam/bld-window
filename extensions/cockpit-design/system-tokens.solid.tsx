import { createSignal, For, Match, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import type { SystemRead, Token, TokenKind } from './refs.ts'
import { own, tokenStyle, tokenVar } from './system-style.web.ts'

type Layout = 'tiles' | 'rows'
const layoutOf = (kind: TokenKind): Layout =>
  ['font', 'size', 'space', 'ease', 'duration', 'plain'].includes(kind) ? 'rows' : 'tiles'

function runsOf(tokens: Token[]) {
  const runs: { layout: Layout; tokens: Token[] }[] = []
  for (const token of tokens) {
    const layout = layoutOf(token.kind)
    const last = runs.at(-1)
    if (last?.layout === layout) last.tokens.push(token)
    else runs.push({ layout, tokens: [token] })
  }
  return runs
}

const glassProperty = {
  'glass-shadow': 'box-shadow',
  'glass-border': 'border',
  'glass-blur': 'backdrop-filter',
} as const

function Tile(props: { token: Token }) {
  const value = () => tokenVar(props.token.name)
  const glass = () => {
    const { kind } = props.token
    return kind in glassProperty
      ? { [glassProperty[kind as keyof typeof glassProperty]]: value() }
      : { background: value() }
  }
  const name = () => <span class="tk-name">--{props.token.name}</span>
  return (
    <div class="tk-tile">
      <Switch
        fallback={
          <span class="tk-photo">
            <span class="tk-glass" style={glass()} />
          </span>
        }
      >
        <Match when={props.token.kind === 'colour'}>
          <span class="tk-swatch" style={{ background: value() }} />
        </Match>
        <Match when={props.token.kind === 'radius'}>
          <span class="tk-radius" style={{ 'border-radius': value() }} />
        </Match>
        <Match when={props.token.kind === 'shadow'}>
          <span class="tk-shadow" style={{ 'box-shadow': value() }} />
        </Match>
      </Switch>
      <Show
        when={props.token.value.length > 40}
        fallback={
          <>
            {name()}
            <span class="tk-value">{props.token.value}</span>
          </>
        }
      >
        <details>
          <summary>
            {name()}
            <span aria-hidden="true" class="tk-value">
              {props.token.value}
            </span>
          </summary>
          <span class="tk-value">{props.token.value}</span>
        </details>
      </Show>
    </div>
  )
}

function TypeRow(props: { token: Token; sample: string }) {
  const font = () => props.token.kind === 'font'
  const style = () => {
    const { name, line, tracking, weight } = props.token
    if (font()) return { 'font-family': tokenVar(name), 'font-size': '22px' }
    return {
      'font-size': `min(${tokenVar(name)}, 96px)`,
      ...(line ? { 'line-height': own(line) } : {}),
      ...(tracking ? { 'letter-spacing': own(tracking) } : {}),
      ...(weight ? { 'font-weight': own(weight) } : {}),
    }
  }
  const values = () =>
    [props.token.value, props.token.line, props.token.tracking, props.token.weight].filter(Boolean)
  return (
    <div class="tk-type">
      <p style={style()}>{font() ? 'Aa Bb Cc 0123' : props.sample}</p>
      <span class="tk-name">--{props.token.name}</span>
      <span class="tk-value">{values().join(' · ')}</span>
    </div>
  )
}

function Motion(props: { token: Token }) {
  const [playing, setPlaying] = createSignal(false)
  const timing = () =>
    props.token.kind === 'ease'
      ? { 'transition-timing-function': tokenVar(props.token.name) }
      : { 'transition-duration': tokenVar(props.token.name) }
  return (
    <Button
      aria-label={`Play --${props.token.name}`}
      class={playing() ? 'tk-motion is-play' : 'tk-motion'}
      onClick={() => {
        setPlaying((on) => !on)
      }}
      size={null}
      variant={null}
    >
      <span class="tk-track">
        <i style={timing()} />
      </span>
      <span class="tk-name">--{props.token.name}</span>
      <span class="tk-value">{props.token.value}</span>
    </Button>
  )
}

function Row(props: { token: Token; sample: string }) {
  return (
    <Switch
      fallback={
        <div class="tk-plain">
          <span class="tk-name">--{props.token.name}</span>
          <span class="tk-value">{props.token.value}</span>
        </div>
      }
    >
      <Match when={props.token.kind === 'font' || props.token.kind === 'size'}>
        <TypeRow sample={props.sample} token={props.token} />
      </Match>
      <Match when={props.token.kind === 'space'}>
        <div class="tk-space">
          <span class="tk-name">--{props.token.name}</span>
          <span class="tk-bar" style={{ width: tokenVar(props.token.name) }} />
          <span class="tk-value">{props.token.value}</span>
        </div>
      </Match>
      <Match when={props.token.kind === 'ease' || props.token.kind === 'duration'}>
        <Motion token={props.token} />
      </Match>
    </Switch>
  )
}

export function Tokens(props: { system: SystemRead; photo: string | undefined }) {
  const groups = () => props.system.tokens?.groups ?? []
  return (
    <div class="ds" style={tokenStyle(props.system, props.photo)}>
      <For each={groups()}>
        {(group) => (
          <section class="token-group">
            <h2>{group.title}</h2>
            <For each={runsOf(group.tokens)}>
              {(run) => (
                <div class={['tk-grid', { 'is-rows': run.layout === 'rows' }]}>
                  <For each={run.tokens}>
                    {(token) =>
                      run.layout === 'rows' ? (
                        <Row sample="The quick brown fox jumps over" token={token} />
                      ) : (
                        <Tile token={token} />
                      )
                    }
                  </For>
                </div>
              )}
            </For>
          </section>
        )}
      </For>
      <p class="ds-credit">
        From <span class="font-mono break-all">{props.system.tokens?.file}</span>
      </p>
      <Show when={props.system.tokens?.left.length}>
        <p class="ds-credit">
          Not shown, because the cockpit cannot check the value:{' '}
          {props.system.tokens?.left.map((name) => `--${name}`).join(', ')}
        </p>
      </Show>
    </div>
  )
}
