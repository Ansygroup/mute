// Interface direction. The web UI is laid out with logical properties, so one set of styles
// Serves left-to-right and right-to-left; this module owns the choice. It sets the `dir`
// Attribute on <html> (every logical rule follows it) and remembers the preference locally,
// The way the local theme path does. Promoting it to AccountPreferences is a later phase.

import { analyticsForCurrentSession } from './analytics';

export type Direction = 'ltr' | 'rtl';

const storageKey = 'nod.direction';
const changeEvent = 'nod:direction';

function savedDirection(): Direction | undefined {
  try {
    const value = window.localStorage.getItem(storageKey);
    return value === 'ltr' || value === 'rtl' ? value : undefined;
  } catch {
    return undefined;
  }
}

export function currentDirection(): Direction {
  return document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';
}

function applyDirection(direction: Direction) {
  const root = document.documentElement;
  root.dir = direction;
  root.dataset.direction = direction;
  window.dispatchEvent(new Event(changeEvent));
}

export function setDirection(direction: Direction) {
  const previous = currentDirection();
  try {
    window.localStorage.setItem(storageKey, direction);
  } catch {}
  applyDirection(direction);
  if (previous !== direction)
    analyticsForCurrentSession()('local_setting_changed', {
      setting: 'direction',
      value: direction,
    });
}

export function subscribeDirection(listener: () => void) {
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
}

export function initializeDirection() {
  applyDirection(savedDirection() ?? 'ltr');
  const storage = (event: StorageEvent) => {
    if (event.key !== storageKey && event.key !== null) return;
    applyDirection(savedDirection() ?? 'ltr');
  };
  window.addEventListener('storage', storage);
  return () => window.removeEventListener('storage', storage);
}
