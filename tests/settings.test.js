// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { loadAgentSettings } from "../src/agents/settings.js";

const KEY = "agentic_os_agent_settings_v2";

describe("agent settings migrations", () => {
  beforeEach(() => localStorage.clear());

  it("adds a newly introduced default skill to an existing saved profile", () => {
    localStorage.setItem(KEY, JSON.stringify({
      coder: { skills: ["my-skill"], skillsVersion: 1 },
    }));
    const settings = loadAgentSettings("coder");
    expect(settings.skills).toContain("frontend-design");
    expect(settings.skills).toContain("my-skill");
    expect(settings.skillsVersion).toBe(2);
  });

  it("does not duplicate the skill on later loads", () => {
    localStorage.setItem(KEY, JSON.stringify({
      coder: { skills: ["frontend-design", "my-skill"], skillsVersion: 2 },
    }));
    const settings = loadAgentSettings("coder");
    expect(settings.skills.filter((s) => s === "frontend-design")).toHaveLength(1);
  });

  it("gives fresh profiles the current default skills", () => {
    expect(loadAgentSettings("coder").skills).toContain("frontend-design");
    expect(loadAgentSettings("reviewer").skills).not.toContain("frontend-design");
  });

  it("defaults the Artist to the local FLUX model", () => {
    expect(loadAgentSettings("artist").imageModel).toBe("local-flux-2-klein-4b");
  });

  it("migrates a saved Artist profile that still points at the old Cloudflare default", () => {
    localStorage.setItem(KEY, JSON.stringify({
      artist: { imageModel: "flux-2-klein-9b", skillsVersion: 2 },
    }));
    expect(loadAgentSettings("artist").imageModel).toBe("local-flux-2-klein-4b");
  });

  it("does not overwrite an explicit Artist image-model choice", () => {
    localStorage.setItem(KEY, JSON.stringify({
      artist: { imageModel: "flux-2-klein-9b", imageModelVersion: 2, skillsVersion: 2 },
    }));
    expect(loadAgentSettings("artist").imageModel).toBe("flux-2-klein-9b");
  });
});
