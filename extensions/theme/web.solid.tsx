import { defineWebExtension, getState } from '@/sdk/solid'

export default defineWebExtension({
  commands: [
    {
      id: 'theme.toggle',
      title: 'Toggle light and dark theme',
      group: 'Ultimate',
      everywhere: true,
      run: (context) => context.setTheme(getState().ui.theme === 'dark' ? 'light' : 'dark'),
    },
  ],
})
