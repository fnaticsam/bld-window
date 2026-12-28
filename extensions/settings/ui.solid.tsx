/** A settings tab with a stable id, title, numeric order (lower first), optional indicator, summary and body. */
export type { Section } from './points.web.ts'
export { SettingsSection, settingsSection } from './points.web.ts'
/**
 * Provided as `true` by an app whose Settings fill a phone: the list of sections first, then the chosen one with Back.
 * Without it a phone shows them as a sheet with the sections along its top.
 */
export { SettingsFillPhone } from './points.web.ts'
/** Provided by an app with sections that do not concern it: they stay out while Settings is open over its `surface`. */
export { SettingsLeftOut } from './points.web.ts'
/** Open the Settings dialog at the requested tab or resume the last selection. */
export { openSettings } from './points.web.ts'
