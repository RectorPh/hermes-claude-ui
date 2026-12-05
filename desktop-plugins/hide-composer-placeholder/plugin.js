// Blank the random composer hint lines ("What are we building?", "Send a follow-up", ...).
// The status placeholders ("Starting Hermes...", "Reconnecting to Hermes…") stay as they are.
// Remove this folder, or turn the plugin off in Settings → Plugins, to get the lines back.
const BLANK = {
  composer: {
    newSessionPlaceholders: [''],
    followUpPlaceholders: ['']
  }
}

export default {
  id: 'hide-composer-placeholder',
  name: 'Hide composer hint text',
  description: 'Removes the random hint lines from the empty message box.',
  register(ctx) {
    // Partial overlay on the bundled English catalog; arrays replace wholesale.
    ctx.i18n.registerAppLocale('en', { translations: BLANK })
  }
}
