// Saves the app's state in this browser. Nothing is sent anywhere.
import { emptyState, isValidState } from './logic.js';

const KEY = 'ivylee:v1';

export function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    if (!raw) return emptyState();
    const data = JSON.parse(raw);
    if (isValidState(data)) return { ...emptyState(), ...data };
  } catch {
    // fall through
  }
  // Keep unreadable data around instead of overwriting it.
  try {
    if (raw) localStorage.setItem(`${KEY}:unreadable`, raw);
  } catch {
    // ignore
  }
  return emptyState();
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

// Asks the browser not to clear this app's data when the device is low on space.
export function requestPersistence() {
  try {
    navigator.storage?.persist?.().catch(() => {});
  } catch {
    // ignore
  }
}

export function makeId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
