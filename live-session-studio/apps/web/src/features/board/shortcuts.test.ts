import { describe, expect, it } from 'vitest';
import { shortcutForEvent, shortcuts, shortcutLabel } from './shortcuts';

describe('shortcut registry', () => {
  it('has unique key combinations for each role and a hint for every action', () => {
    for (const role of ['trainer', 'learner'] as const) {
      const assigned = shortcuts.filter((entry) => (entry.roles as readonly string[]).includes(role)).flatMap((entry) => entry.keys);
      expect(new Set(assigned).size).toBe(assigned.length);
    }
    for (const action of shortcuts) expect(shortcutLabel(action.id)).toContain(action.label);
  });
  it('resolves modifier variants, role restrictions, and blocks every typing surface', () => {
    expect(shortcutForEvent(new KeyboardEvent('keydown', { key: 'A', shiftKey: true }), 'trainer')).toBe('line');
    expect(shortcutForEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true }), 'trainer')).toBe('undo');
    expect(shortcutForEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true }), 'trainer')).toBe('redo');
    expect(shortcutForEvent(new KeyboardEvent('keydown', { key: 'r' }), 'learner')).toBeUndefined();
    for (const tag of ['input', 'textarea', 'div']) {
      const element = document.createElement(tag);
      if (tag === 'div') element.setAttribute('contenteditable', 'true');
      for (const action of shortcuts) {
        const event = new KeyboardEvent('keydown', { key: action.keys[0] });
        Object.defineProperty(event, 'target', { value: element });
        expect(shortcutForEvent(event, 'trainer')).toBeUndefined();
      }
    }
  });
});
