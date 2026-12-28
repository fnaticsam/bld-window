import { createHash } from 'node:crypto'

const style = `
* { box-sizing: border-box; margin: 0; }
html { background: #f0e8e3; color: #212d29; color-scheme: light; font: 16px/1.5 system-ui, sans-serif; }
body { min-height: 100dvh; display: grid; place-content: center; justify-items: center; text-align: center;
  padding: max(24px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom)); }
div { position: relative; width: 52px; height: 47px; margin-bottom: 24px; }
i { position: absolute; bottom: 0; left: 0; width: 24px; height: 22px; border-radius: 5.5px; background: #b9a0f2;
  forced-color-adjust: none; animation: drop .5s cubic-bezier(.3, 1.5, .6, 1) both; }
i:nth-child(2) { left: 28px; animation-delay: .1s; }
i:nth-child(3) { left: 14px; bottom: 25px; background: #7341ce; animation-delay: .2s; }
@keyframes drop { from { opacity: 0; transform: translateY(-40px) rotate(-7deg); } }
h1 { font-size: 24px; line-height: 1.25; font-weight: 600; letter-spacing: -.01em; }
p { max-width: 300px; margin-top: 8px; color: #626a66; }
code { font: 600 16px ui-monospace, monospace; color: #7341ce; white-space: nowrap; }
form { width: 260px; margin-top: 28px; display: grid; gap: 12px; }
label { font-size: 14px; color: #626a66; }
input, button { width: 100%; height: 52px; border: 0; border-radius: 14px; font: inherit; }
input { background: #fffdfc; color: inherit; text-align: center; font: 600 22px ui-monospace, monospace;
  letter-spacing: .12em; box-shadow: inset 0 0 0 1px #45352a2b; }
button { background: #253d36; color: #fff; font-weight: 600; cursor: pointer; }
:focus-visible { outline: 2px solid #7341ce; outline-offset: 2px; }
[role=alert] { color: #a8321f; }
@media (prefers-reduced-motion: reduce) { i { animation: none; } }
`

export const pageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': `default-src 'none'; style-src 'sha256-${createHash('sha256').update(style).digest('base64')}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
}

export const page = (problem?: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#f0e8e3">
<meta name="apple-mobile-web-app-capable" content="yes">
<title>Pair this device</title>
<style>${style}</style>
</head>
<body>
<div aria-hidden="true"><i></i><i></i><i></i></div>
<h1>Pair this device</h1>
<p>On your computer, open a terminal and type <code>bld phone add</code></p>
<form method="post" action="/pair">
<label for="code">Then enter the code it shows</label>
<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="9" required autofocus>
<button>Pair</button>
${problem ? `<p role="alert">${problem}</p>` : ''}
</form>
</body>
</html>
`
