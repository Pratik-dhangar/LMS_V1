import type { Role } from '@live-session-studio/protocol';

type Shortcut = { id: string; keys: readonly string[]; label: string; group: 'Tools' | 'View' | 'Edit'; roles: readonly Role[] };
const both: readonly Role[] = ['trainer', 'learner'];
const host: readonly Role[] = ['trainer'];
export const shortcuts = [
  { id: 'select', keys: ['v'], label: 'Select', group: 'Tools', roles: host },
  { id: 'hand', keys: ['h'], label: 'Hand', group: 'Tools', roles: both },
  { id: 'pen', keys: ['p'], label: 'Pen', group: 'Tools', roles: both },
  { id: 'highlighter', keys: ['m'], label: 'Highlighter', group: 'Tools', roles: both },
  { id: 'eraser', keys: ['e'], label: 'Eraser', group: 'Tools', roles: host },
  { id: 'laser', keys: ['l'], label: 'Laser pointer', group: 'Tools', roles: both },
  { id: 'rectangle', keys: ['r'], label: 'Rectangle', group: 'Tools', roles: host },
  { id: 'ellipse', keys: ['o'], label: 'Ellipse', group: 'Tools', roles: host },
  { id: 'triangle', keys: ['g'], label: 'Triangle', group: 'Tools', roles: host },
  { id: 'arrow', keys: ['a'], label: 'Arrow', group: 'Tools', roles: host },
  { id: 'line', keys: ['shift+a'], label: 'Line', group: 'Tools', roles: host },
  { id: 'text', keys: ['t'], label: 'Text', group: 'Tools', roles: host },
  { id: 'panHold', keys: ['space'], label: 'Hold to pan', group: 'View', roles: both },
  { id: 'fit', keys: ['1'], label: 'Fit all', group: 'View', roles: host },
  { id: 'selection', keys: ['2'], label: 'Zoom to selection', group: 'View', roles: host },
  { id: 'reset', keys: ['0'], label: '100%', group: 'View', roles: both },
  { id: 'zoomIn', keys: ['+', '='], label: 'Zoom in', group: 'View', roles: both },
  { id: 'zoomOut', keys: ['-'], label: 'Zoom out', group: 'View', roles: both },
  { id: 'undo', keys: ['mod+z'], label: 'Undo', group: 'Edit', roles: host },
  { id: 'redo', keys: ['mod+shift+z', 'ctrl+y'], label: 'Redo', group: 'Edit', roles: host },
  { id: 'delete', keys: ['delete'], label: 'Delete selection', group: 'Edit', roles: host },
  { id: 'escape', keys: ['escape'], label: 'Clear selection', group: 'Edit', roles: host },
  { id: 'help', keys: ['?'], label: 'Keyboard shortcuts', group: 'Edit', roles: both },
] as const satisfies readonly Shortcut[];
export type ShortcutId = typeof shortcuts[number]['id'];

export function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])'));
}

export function shortcutForEvent(event: KeyboardEvent, role: Role): ShortcutId | undefined {
  if (isTypingTarget(event.target) || event.altKey) return;
  const key = event.key === ' ' ? 'space' : event.key.toLowerCase();
  for (const shortcut of shortcuts) {
    if (!(shortcut.roles as readonly Role[]).includes(role)) continue;
    for (const combination of shortcut.keys) {
      const parts = combination.split('+');
      const base = combination === '+' ? '+' : parts.at(-1)!;
      const mod = parts.includes('mod');
      const ctrl = parts.includes('ctrl');
      const shift = parts.includes('shift');
      if (base !== key || (mod ? !(event.ctrlKey || event.metaKey) : ctrl ? !event.ctrlKey || event.metaKey : event.ctrlKey || event.metaKey)) continue;
      if (event.shiftKey !== shift && !['+', '?', '='].includes(base)) continue;
      return shortcut.id;
    }
  }
}

export function shortcutLabel(id: ShortcutId): string {
  const shortcut = shortcuts.find((item) => item.id === id)!;
  const key = shortcut.keys[0].replace('mod', 'Ctrl/⌘').replace('ctrl', 'Ctrl').replace('shift', 'Shift').toUpperCase();
  return `${shortcut.label} (${key})`;
}
