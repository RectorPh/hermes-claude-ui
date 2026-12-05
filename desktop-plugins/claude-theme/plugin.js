// Claude theme with a real Light/Dark pair for the Appearance toggle.
// Light = warm paper background + ink text from "bulky-reverse-split-brief v4.html".
// Dark  = same palette as the claude-dark skin. Font is not set here (app font stays).
// Remove this folder, or turn the plugin off in Settings → Plugins, to drop the theme.
import { THEMES_AREA } from '@hermes/plugin-sdk'

const THEME = {
  "name": "claude",
  "label": "Claude",
  "description": "Light: warm paper + ink (brief v4). Dark: Claude Code gray. Clay accent.",
  "colors": {
    "background": "#faf9f5",
    "foreground": "#1f1e1c",
    "card": "#f5f4f0",
    "cardForeground": "#1f1e1c",
    "muted": "#f1f0ec",
    "mutedForeground": "#6a675f",
    "popover": "#efeeea",
    "popoverForeground": "#1f1e1c",
    "primary": "#a15035",
    "primaryForeground": "#ffffff",
    "secondary": "#eee1da",
    "secondaryForeground": "#1f1e1c",
    "accent": "#efe5de",
    "accentForeground": "#1f1e1c",
    "border": "#e6e3da",
    "input": "#f2f0e8",
    "ring": "#a15035",
    "midground": "#a15035",
    "midgroundForeground": "#ffffff",
    "composerRing": "#a15035",
    "destructive": "#c62828",
    "destructiveForeground": "#ffffff",
    "sidebarBackground": "#f7f6f2",
    "sidebarBorder": "#e6e3da",
    "userBubble": "#efe5de",
    "userBubbleBorder": "#e6e3da"
  },
  "darkColors": {
    "background": "#191919",
    "foreground": "#efefef",
    "card": "#222222",
    "cardForeground": "#efefef",
    "muted": "#262626",
    "mutedForeground": "#9e9e9e",
    "popover": "#2a2a2a",
    "popoverForeground": "#efefef",
    "primary": "#d97757",
    "primaryForeground": "#161616",
    "secondary": "#4f332a",
    "secondaryForeground": "#efefef",
    "accent": "#3c2a24",
    "accentForeground": "#efefef",
    "border": "#2a2a2a",
    "input": "#303030",
    "ring": "#d97757",
    "midground": "#d97757",
    "midgroundForeground": "#161616",
    "composerRing": "#d97757",
    "destructive": "#e5675c",
    "destructiveForeground": "#161616",
    "sidebarBackground": "#1d1d1d",
    "sidebarBorder": "#2a2a2a",
    "userBubble": "#3c2a24",
    "userBubbleBorder": "#2a2a2a"
  },
  "customCSS": "/* Claude theme (plugin claude-theme): quiet composer, no left-pane shadow. Font untouched. */\n[data-slot=\"aui_assistant-message-root\"] { line-height: 1.6; }\nhtml.dark [data-slot=\"aui_assistant-message-root\"] { color: #efefef; }\nhtml:not(.dark) [data-slot=\"aui_assistant-message-root\"] { color: #2e2c29; }\n\nhtml [data-slot='composer-surface'],\nhtml [data-slot='composer-surface']:hover,\nhtml [data-slot='composer-surface']:focus-within,\nhtml [data-slot='composer-surface']:has([data-slot='composer-rich-input']:focus-visible) {\n  border-color: #414141 !important; box-shadow: none !important; outline: none !important;\n}\nhtml:not(.dark) [data-slot='composer-surface'],\nhtml:not(.dark) [data-slot='composer-surface']:hover,\nhtml:not(.dark) [data-slot='composer-surface']:focus-within,\nhtml:not(.dark) [data-slot='composer-surface']:has([data-slot='composer-rich-input']:focus-visible) {\n  border-color: #d8d4c8 !important;\n}\nhtml [data-slot='composer-rich-input'],\nhtml [data-slot='composer-rich-input']:focus,\nhtml [data-slot='composer-rich-input']:focus-visible { outline: none !important; box-shadow: none !important; }\nhtml.dark [data-slot='composer-root'],\nhtml.dark [data-slot='composer-root'][data-thread-scrolled-up] { --composer-fill: #303030; }\nhtml:not(.dark) [data-slot='composer-root'],\nhtml:not(.dark) [data-slot='composer-root'][data-thread-scrolled-up] { --composer-fill: #ffffff; }\n\n[data-contrib-shell] > div > [data-tree-split] > div:nth-child(1) > div > div { box-shadow: none !important; filter: none !important; }\n[data-contrib-shell] > div > [data-tree-split] > div:nth-child(1) > div > div::before,\n[data-contrib-shell] > div > [data-tree-split] > div:nth-child(1) > div > div::after { box-shadow: none !important; }"
}

export default {
  id: 'claude-theme',
  name: 'Claude theme (light + dark)',
  description: 'Adds the "Claude" desktop theme with a light and a dark palette.',
  register(ctx) {
    ctx.register({ id: 'claude', area: THEMES_AREA, data: THEME })
  }
}
