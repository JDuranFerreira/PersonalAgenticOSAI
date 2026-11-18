/* ==========================================================================
   Agentic OS — UI settings (theme, background effects)
   Tiny module shared by Settings tab and the early boot in main.jsx so the
   saved theme applies before the first paint (no flash of the wrong theme).
   Persisted in localStorage under "agentic_os_ui".
   ========================================================================== */

const STORAGE_KEY = "agentic_os_ui";

export const THEMES = [
  { id: "cyberpunk", name: "Cyberpunk Night", hint: "Neon grid on black — the original look" },
  { id: "daylight", name: "Daylight", hint: "Paper-light surface with a blue accent" },
];

export const DEFAULT_UI_SETTINGS = { theme: "cyberpunk", effects: true, keepListening: false };

export function loadUiSettings() {
  try {
    return { ...DEFAULT_UI_SETTINGS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") };
  } catch {
    return { ...DEFAULT_UI_SETTINGS };
  }
}

export function saveUiSettings(settings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...loadUiSettings(), ...settings }));
}

/** Apply theme + effects to <html>: data-theme attribute and no-fx class. */
export function applyUiSettings(settings) {
  const root = document.documentElement;
  if (settings.theme === "daylight") root.setAttribute("data-theme", "day");
  else root.removeAttribute("data-theme");
  root.classList.toggle("no-fx", settings.effects === false);
}
