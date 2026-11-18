/* ==========================================================================
   Agentic OS — Settings tab
   App-level preferences that live outside any agent: appearance (theme,
   background effects) and local data maintenance.
   UI settings persist in localStorage ("agentic_os_ui") via utils/theme.js.
   ========================================================================== */
import { useState, useEffect } from "react";
import { CheckCircle2, Eraser, Palette, Sparkles, Sun, Moon, RotateCcw, Info, Mic, RefreshCw, Volume2 } from "lucide-react";
import { THEMES, loadUiSettings, saveUiSettings, applyUiSettings } from "../utils/theme";
import { kokoroHealth } from "../utils/tts";
import { version as APP_VERSION } from "../../package.json";
import "./Settings.css";

const CONVERSATION_KEYS = ["agentic_os_conversations", "agentic_os_conversations_updated"];

export default function Settings() {
  const [ui, setUi] = useState(loadUiSettings());
  const [confirmClear, setConfirmClear] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [voiceHealth, setVoiceHealth] = useState(null);

  useEffect(() => {
    let alive = true;
    kokoroHealth().then((h) => { if (alive) setVoiceHealth(h); });
    return () => { alive = false; };
  }, []);

  const update = (patch) => {
    const next = { ...ui, ...patch };
    setUi(next);
    saveUiSettings(next);
    applyUiSettings(next);
  };

  const clearConversations = () => {
    for (const key of CONVERSATION_KEYS) localStorage.removeItem(key);
    setConfirmClear(false);
    setCleared(true);
    setTimeout(() => setCleared(false), 2500);
  };

  const resetPanelWidths = () => {
    const widthKeys = Object.keys(localStorage).filter((k) => k.startsWith("agentic_os_width_"));
    for (const key of widthKeys) localStorage.removeItem(key);
    window.location.reload();
  };

  return (
    <section className="settings-page">
      <header className="settings-header">
        <div className="settings-title-group">
          <span className="settings-brand-icon"><Palette size={21} /></span>
          <div>
            <div className="settings-eyebrow">Your preferences</div>
            <h1>Settings</h1>
            <p>Appearance and local data. Everything is stored on this computer only.</p>
          </div>
        </div>
      </header>

      <div className="settings-content">
        {/* ---------------- Appearance ---------------- */}
        <section className="settings-card">
          <h2><Sun size={15} /> Appearance</h2>

          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-label">Theme</span>
              <span className="settings-hint">Applies instantly and is remembered across reloads.</span>
            </div>
          </div>
          <div className="settings-theme-grid" role="radiogroup" aria-label="Theme">
            {THEMES.map((t) => {
              const selected = ui.theme === t.id;
              return (
                <button
                  key={t.id}
                  role="radio"
                  aria-checked={selected}
                  className={`settings-theme-card ${selected ? "selected" : ""}`}
                  onClick={() => update({ theme: t.id })}
                >
                  {t.id === "daylight" ? <Sun size={16} /> : <Moon size={16} />}
                  <span className="settings-theme-name">{t.name}</span>
                  <span className="settings-theme-hint">{t.hint}</span>
                  {selected && <CheckCircle2 size={14} className="settings-theme-check" />}
                </button>
              );
            })}
          </div>

          <div className="settings-row settings-row-bordered">
            <div className="settings-row-text">
              <span className="settings-label"><Sparkles size={13} /> Background effects</span>
              <span className="settings-hint">Animated grid, glow orbs and the CRT scanline. Turn off for a calmer, static background.</span>
            </div>
            <button
              className={`settings-switch ${ui.effects ? "on" : ""}`}
              role="switch"
              aria-checked={ui.effects}
              aria-label="Background effects"
              onClick={() => update({ effects: !ui.effects })}
            >
              <span className="settings-switch-knob" />
            </button>
          </div>
        </section>

        {/* ---------------- Local data ---------------- */}
        <section className="settings-card">
          <h2><Eraser size={15} /> Local data</h2>

          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-label">Conversation history</span>
              <span className="settings-hint">Delete every chat stored in this browser (Chat tab and Zazu panel). Agent settings, memory and the Vault are untouched.</span>
            </div>
            <div className="settings-row-actions">
              {confirmClear ? (
                <>
                  <button className="settings-btn danger" onClick={clearConversations}>Yes, delete all</button>
                  <button className="settings-btn" onClick={() => setConfirmClear(false)}>Keep</button>
                </>
              ) : (
                <button className="settings-btn" onClick={() => setConfirmClear(true)}>Clear chats…</button>
              )}
              {cleared && <span className="settings-ok">Deleted</span>}
            </div>
          </div>

          <div className="settings-row settings-row-bordered">
            <div className="settings-row-text">
              <span className="settings-label">Panel widths</span>
              <span className="settings-hint">Reset the draggable panel sizes (chat sidebar, right rail, vault tree) to their defaults.</span>
            </div>
            <div className="settings-row-actions">
              <button className="settings-btn" onClick={resetPanelWidths}><RotateCcw size={13} /> Reset widths</button>
            </div>
          </div>
        </section>

        {/* ---------------- Voice ---------------- */}
        <section className="settings-card">
          <h2><Volume2 size={15} /> Voice</h2>

          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-label">
                <span className={`settings-dot ${voiceHealth?.ok ? "ok" : voiceHealth ? "down" : "checking"}`} />
                Local voice service (Kokoro)
              </span>
              <span className="settings-hint">
                {voiceHealth === null
                  ? "Checking the voice service…"
                  : voiceHealth.ok
                    ? `Running locally on port 8765 — ${voiceHealth.voice} @ ${voiceHealth.speed}x on ${voiceHealth.service?.device || "GPU"}. No cloud TTS, no per-call cost.`
                    : `Offline — ${voiceHealth.reason || "port 8765 is not responding"}. Zazu falls back to the browser voice until it starts.`}
              </span>
            </div>
            <div className="settings-row-actions">
              <button className="settings-btn" onClick={() => { setVoiceHealth(null); kokoroHealth().then(setVoiceHealth); }}>
                <RefreshCw size={13} /> Check
              </button>
            </div>
          </div>

          <div className="settings-row settings-row-bordered">
            <div className="settings-row-text">
              <span className="settings-label"><RefreshCw size={13} /> Keep listening after a command</span>
              <span className="settings-hint">
                Off (default): the mic turns off after one command — click it again for the next one. On: the mic stays armed, but audio is ignored while Zazu is speaking and later commands must start with “Zazu” — that stops him hearing his own replies as new orders.
              </span>
            </div>
            <button
              className={`settings-switch ${ui.keepListening ? "on" : ""}`}
              role="switch"
              aria-checked={Boolean(ui.keepListening)}
              aria-label="Keep listening after a command"
              onClick={() => update({ keepListening: !ui.keepListening })}
            >
              <span className="settings-switch-knob" />
            </button>
          </div>

          <div className="settings-row settings-row-bordered">
            <div className="settings-row-text">
              <span className="settings-label"><Mic size={13} /> How Zazu speaks and listens</span>
              <span className="settings-hint">
                Kokoro is <b>local and unlimited</b> (CUDA on this machine, proxied through the OS server). Its <code>bm_george</code> voice is English-only, so <b>Polish text is read by a browser voice instead</b> — Kokoro would mispronounce diacritics. When the local service is down, English text also falls back to the browser voice. The microphone uses local faster-whisper STT on the same service. Per-agent voice on/off and engine choice are in the Agents tab.
              </span>
            </div>
          </div>
        </section>

        {/* ---------------- About ---------------- */}
        <section className="settings-card settings-about">
          <h2><Info size={15} /> About</h2>
          <p>
            Agentic OS <b className="settings-version">v{APP_VERSION}</b> · local-first agent desktop. The Vault lives at
            {" "}<code>C:\AIAssistant\AIAccess\Vault</code>, the OS source at <code>C:\AIAssistant\AgenticOS</code>.
            Zazu coordinates from the panel on the right of every tab.
          </p>
        </section>
      </div>
    </section>
  );
}
