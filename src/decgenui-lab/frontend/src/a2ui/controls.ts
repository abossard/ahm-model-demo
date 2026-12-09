import type { IconName } from "./contracts";

/** Pure calculations behind the Basic Catalog controls. The renderers call them. They hold no state. */

// ---- choice picker ----

/** The selected values after a click. A single choice replaces the selection. A multiple choice toggles the option. */
export function nextChoiceValue(current: readonly string[], option: string, multiple: boolean): string[] {
  if (!multiple) return [option];
  return current.includes(option) ? current.filter(value => value !== option) : [...current, option];
}

export function filterChoices<T extends { label: string }>(options: readonly T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  return needle === "" ? [...options] : options.filter(option => option.label.toLowerCase().includes(needle));
}

// ---- tabs ----

/** The tab that an arrow, Home or End key selects, or null for any other key. */
export function nextTabIndex(current: number, key: string, count: number): number | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return (current + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

// ---- slider ----

export function sliderStep(min: number, max: number, steps: number | undefined): number | "any" {
  return steps === undefined ? "any" : (max - min) / steps;
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ---- chat composer ----

/** Enter sends. Shift+Enter adds a line. A key that confirms an IME composition does not send. */
export function shouldSendOnKey(event: { key: string; shiftKey: boolean; isComposing: boolean }): boolean {
  return event.key === "Enter" && !event.shiftKey && !event.isComposing;
}

// ---- icons ----

/** Stroke icons on a 24 by 24 grid. Every name of the catalog maps to a path, so no icon needs markup from the agent. */
export const ICON_PATHS: Readonly<Record<IconName, string>> = {
  accountCircle: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 7.5a3 3 0 110 6 3 3 0 010-6zM6.5 18c1.2-2 3.2-3 5.5-3s4.3 1 5.5 3",
  add: "M12 5v14M5 12h14",
  arrowBack: "M19 12H5M11 6l-6 6 6 6",
  arrowForward: "M5 12h14M13 6l6 6-6 6",
  attachFile: "M20 11l-8.5 8.5a5 5 0 01-7-7L13 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L14 7",
  calendarToday: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  call: "M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 10.5a3.5 3.5 0 110 7 3.5 3.5 0 010-7z",
  check: "M5 12l5 5L20 7",
  close: "M6 6l12 12M18 6L6 18",
  delete: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  edit: "M4 20l1-4L16 5l3 3L8 19l-4 1zM14 7l3 3",
  event: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h3v3H8z",
  error: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 7.5v5.5M12 16.5h.01",
  fastForward: "M4 6l8 6-8 6zM13 6l8 6-8 6z",
  favorite: "M12 20s-7-4.5-7-10a4 4 0 017-2.5A4 4 0 0119 10c0 5.5-7 10-7 10z",
  favoriteOff: "M12 20s-7-4.5-7-10a4 4 0 017-2.5A4 4 0 0119 10c0 5.5-7 10-7 10zM4 4l16 16",
  folder: "M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z",
  help: "M12 3a9 9 0 100 18 9 9 0 000-18zM9.5 9.5a2.5 2.5 0 114 2c-1 .7-1.5 1.2-1.5 2.5M12 17h.01",
  home: "M4 11l8-7 8 7M6 10v10h4v-6h4v6h4V10",
  info: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7.5h.01",
  locationOn: "M12 21s-6-6-6-11a6 6 0 0112 0c0 5-6 11-6 11zM12 7.5a2.5 2.5 0 110 5 2.5 2.5 0 010-5z",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3",
  lockOpen: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 016.7-1.4",
  mail: "M3 6h18v12H3zM3 7l9 7 9-7",
  menu: "M4 7h16M4 12h16M4 17h16",
  moreVert: "M12 5h.01M12 12h.01M12 19h.01",
  moreHoriz: "M5 12h.01M12 12h.01M19 12h.01",
  notificationsOff: "M6 17h12l-2-3v-4a4 4 0 00-8 0v4zM10 20a2 2 0 004 0M4 4l16 16",
  notifications: "M6 17h12l-2-3v-4a4 4 0 00-8 0v4zM10 20a2 2 0 004 0",
  pause: "M8 5v14M16 5v14",
  payment: "M3 6h18v12H3zM3 10h18M6 15h4",
  person: "M12 4a4 4 0 110 8 4 4 0 010-8zM5 20c1-4 4-6 7-6s6 2 7 6",
  phone: "M8 3h8v18H8zM11 18h2",
  photo: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 9h.01",
  play: "M8 5l11 7-11 7z",
  print: "M7 8V4h10v4M7 17H4v-7h16v7h-3M7 14h10v6H7z",
  refresh: "M20 5v5h-5M4 19v-5h5M18.5 9A7 7 0 005.5 8M5.5 15A7 7 0 0018.5 16",
  rewind: "M20 6l-8 6 8 6zM11 6l-8 6 8 6z",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l4 4",
  send: "M3 11l18-8-8 18-2-8z",
  settings: "M12 9a3 3 0 100 6 3 3 0 000-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1",
  share: "M18 5a2 2 0 110 4 2 2 0 010-4zM6 10a2 2 0 110 4 2 2 0 010-4zM18 15a2 2 0 110 4 2 2 0 010-4zM8 11l8-4M8 13l8 4",
  shoppingCart: "M3 4h3l2 11h10l2-8H7M9 20h.01M17 20h.01",
  skipNext: "M6 5l9 7-9 7zM18 5v14",
  skipPrevious: "M18 5l-9 7 9 7zM6 5v14",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  starHalf: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9zM12 3v14",
  starOff: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9zM4 4l16 16",
  stop: "M6 6h12v12H6z",
  upload: "M12 20V9M7 14l5-5 5 5M5 4h14",
  visibility: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9.5a2.5 2.5 0 110 5 2.5 2.5 0 010-5z",
  visibilityOff: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM4 4l16 16",
  volumeDown: "M4 9h4l5-4v14l-5-4H4zM16 9.5a4 4 0 010 5",
  volumeMute: "M4 9h4l5-4v14l-5-4H4z",
  volumeOff: "M4 9h4l5-4v14l-5-4H4zM16 9l5 6M21 9l-5 6",
  volumeUp: "M4 9h4l5-4v14l-5-4H4zM16 9.5a4 4 0 010 5M18.5 7a8 8 0 010 10",
  warning: "M12 4l9 16H3zM12 10v4M12 17h.01",
};

/** The path of a named icon, or the help icon for a name the catalog does not list. */
export function iconPathFor(name: string): string {
  return Object.hasOwn(ICON_PATHS, name) ? ICON_PATHS[name as IconName] : ICON_PATHS.help;
}

/** A path from the agent is data for the d attribute. Only path commands, numbers and separators pass. */
export function sanitizeSvgPath(path: string): string | null {
  return path.length > 0 && path.length <= 2000 && /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]+$/.test(path) ? path : null;
}
