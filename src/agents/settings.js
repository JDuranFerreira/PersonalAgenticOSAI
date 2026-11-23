/* ==========================================================================
   Agentic OS — Agent settings store
   Per-agent settings (persona, model, wake word, voice) persisted in
   localStorage. Editors dispatch "zazu-settings-changed" so live components
   (e.g. the ZazuPanel right sidebar) pick changes up immediately.
   ========================================================================== */
import { ZAZU, ZAZU_FAST_MODELS, ZAZU_LOCAL_MODELS, FUTURE_AGENTS, resolveSystem } from "./zazu";

const SETTINGS_KEY = "agentic_os_agent_settings_v2";
export const SETTINGS_EVENT = "agentic_os-agent-settings-changed";
// The Artist generates images on this machine via ComfyUI (127.0.0.1:8188).
// Cloudflare models remain selectable in the Agents tab, but local is default.
export const LOCAL_IMAGE_MODEL_ID = "local-flux-2-klein-4b";
const IMAGE_MODEL_VERSION = 2;

// One-time migrations for skills newly added to an agent's defaults, so an
// existing saved profile gains them without losing the user's own selections.
const SKILLS_VERSION = 2;
const SKILL_ADDITIONS = { 2: { coder: ["frontend-design"] } };

function defaults(agentId) {
  const agent = agentId === "zazu" ? ZAZU : FUTURE_AGENTS.find((a) => a.id === agentId);
  if (!agent) {
    return {
      name: "Unknown Agent",
      role: "Agent",
      description: "Agent settings",
      system: "You are an agent.",
      promptVersion: 1,
      wakeWord: "agent",
      model: ZAZU_FAST_MODELS[0].id,
      fallbackModel: "",
      localModel: ZAZU_LOCAL_MODELS[0].id,
      skills: [],
      skillsVersion: SKILLS_VERSION,
      imageModel: LOCAL_IMAGE_MODEL_ID,
      voice: true,
      ttsEngine: "kokoro",
      ttsVoice: "",
    };
  }

  return {
    name: agent.name,
    role: agent.role,
    description: agent.description || `Agent ${agent.name}`, // fallback to id if no description
    system: resolveSystem(agent) || `You are ${agent.name}, an agent of Agentic OS.`,
    promptVersion: agent.promptVersion || 1,
    wakeWord: agent.wakeWord || "agent",
    model: ZAZU_FAST_MODELS[0].id,
    fallbackModel: "",
    localModel: ZAZU_LOCAL_MODELS[0].id,
    skills: agent.defaultSkills || [],
    skillsVersion: SKILLS_VERSION,
    ...(agentId === "artist" ? { imageModel: LOCAL_IMAGE_MODEL_ID, imageModelVersion: IMAGE_MODEL_VERSION } : {}),
    voice: agentId === "zazu",
    ttsEngine: "kokoro",
    ttsVoice: "",
  };
}

export function loadAgentSettings(agentId) {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults(agentId);
    const all = JSON.parse(raw);
    const base = defaults(agentId);
    const stored = all[agentId] || {};
    const merged = { ...base, ...stored };
    // Upgrade an outdated stored prompt to the profile's current one (Zazu
    // included — bumping promptVersion in zazu.js refreshes it once, then
    // user edits stick again).
    const oldGenericPrompt = `You are ${base.name}, an agent of Agentic OS.`;
    const versionOutdated = (stored.promptVersion ?? 1) !== base.promptVersion;
    if (!stored.system || stored.system === oldGenericPrompt || versionOutdated) {
      merged.system = base.system;
      merged.promptVersion = base.promptVersion;
    }
    // Add skills introduced after this profile was first saved.
    const skillsVersion = Number(stored.skillsVersion ?? 1);
    if (skillsVersion < SKILLS_VERSION) {
      merged.skills = Array.isArray(merged.skills) ? [...merged.skills] : [];
      for (let v = skillsVersion + 1; v <= SKILLS_VERSION; v++) {
        for (const slug of SKILL_ADDITIONS[v]?.[agentId] ?? []) {
          if (!merged.skills.includes(slug)) merged.skills.push(slug);
        }
      }
    }
    merged.skillsVersion = SKILLS_VERSION;
    // One-time: the Artist defaulted to the Cloudflare 9B model. Move existing
    // profiles that never changed it onto the local ComfyUI model. An explicit
    // choice of any other model is left untouched.
    if (agentId === "artist") {
      if (Number(stored.imageModelVersion ?? 1) < IMAGE_MODEL_VERSION && stored.imageModel === "flux-2-klein-9b") {
        merged.imageModel = LOCAL_IMAGE_MODEL_ID;
      }
      merged.imageModelVersion = IMAGE_MODEL_VERSION;
    }
    return merged;
  } catch {
    return defaults(agentId);
  }
}

export function saveAgentSettings(agentId, settings) {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const all = raw ? JSON.parse(raw) : {};
    all[agentId] = settings;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(all));
    window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: { agentId, settings } }));
  } catch {
  }
}

export function resetAgentSettings(agentId) {
  const def = defaults(agentId);
  saveAgentSettings(agentId, def);
  return def;
}

export function getAgentIcon(agentId) {
  if (agentId === "zazu") return "zazuAvatar"; // handled specially
  const agent = FUTURE_AGENTS.find((a) => a.id === agentId);
  return agent?.icon || "bot";
}

export function getAgentById(agentId) {
  if (agentId === "zazu") return ZAZU;
  return FUTURE_AGENTS.find((a) => a.id === agentId);
}
