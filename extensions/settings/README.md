Settings opens as a dialog over the current surface. One tab is visible at a time. On phones the tab list scrolls horizontally, or, where it fills the screen, Back goes from a section to the list and then closes Settings.

An extension adds a tab from its own `web.solid.tsx` with `settingsSection({ id, title, order, summary, body })`
from `ui.solid.tsx` (the `settings.section` web point). The active tab shows its summary beside the heading and
its controls below. An optional `indicator` can flag a problem beside the tab name even while another tab is open.

`openSettings(id)` selects that tab directly. Without an id, Settings restores the last selected tab from
`ext.settings.open`. Close or press Escape to return to the surface underneath.

An app provides `SettingsLeftOut` to leave out the sections that do not concern it while Settings is open over its surface. A direct `openSettings(id)` still opens one of them.

Settings belongs to the core tier so the extension manager can always turn extensions back on.
