/** The cockpit's window: what it is built from. It has no service for other extensions. */

/** The shared parts and the pages every window has: enabling the window turns them on. */
export const requires = [
  'cockpit',
  'cockpit-lane',
  'cockpit-inbox',
  'cockpit-design',
  'cockpit-confirm',
  'cockpit-notify',
  'cockpit-models',
]
/** Telemetry, the usage meter and the icons of places; without it the window has none of them. */
export const wants = ['cockpit-system']
