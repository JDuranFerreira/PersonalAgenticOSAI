// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Chat from "../src/components/Chat.jsx";
import { fsList, fsRead, readSkill } from "../src/utils/api";
import { createDelegationConversation, updateDelegationConversation } from "../src/utils/delegationConversations.js";

const streamChatMock = vi.fn();
const generateCloudImageMock = vi.fn();
vi.mock("../src/utils/api", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    fetchModels: vi.fn(async () => ({ models: {} })),
    readSkill: vi.fn(async (slug) => ({ name: slug, content: `Test instructions for ${slug}` })),
    ragQuery: vi.fn(async () => []),
    streamChat: (...args) => streamChatMock(...args),
    generateCloudImage: (...args) => generateCloudImageMock(...args),
    fsList: vi.fn(async (dir) => ({ path: dir, entries: [{ type: "dir", name: "Blind Delivery" }] })),
    fsRead: vi.fn(async (file) => ({ path: file, content: `Contents of ${file}`, truncated: false })),
  };
});
vi.mock("../src/components/ResizeHandle.jsx", () => ({ default: () => null }));
vi.mock("../src/components/ModelSelector.jsx", () => ({ default: () => null }));

async function* reply(text) {
  yield text;
}

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  streamChatMock.mockReset();
  streamChatMock.mockImplementation(() => reply("Assistant reply"));
  generateCloudImageMock.mockReset();
  generateCloudImageMock.mockResolvedValue({ model: "FLUX.2 Klein 4B (Local)", path: "Vault/Images/test.png" });
  readSkill.mockReset();
  readSkill.mockImplementation(async (slug) => ({ name: slug, content: `Test instructions for ${slug}` }));
  fsRead.mockReset();
  fsRead.mockImplementation(async (file) => ({ path: file, content: `Contents of ${file}`, truncated: false }));
});
afterEach(() => cleanup());

describe("chat turn handling", () => {
  it("opens a delegated specialist in a separate conversation and shows live progress", async () => {
    render(<Chat />);
    const conversationId = createDelegationConversation({
      delegationId: "delegate-chat-test",
      agentId: "coder",
      agentName: "Coder",
      model: "openrouter/example",
      task: "Inspect the input migration",
    });

    expect(await screen.findByText(/Coder is starting the task/)).toBeTruthy();
    expect(screen.getByLabelText("Chat as").value).toBe("coder");
    expect(screen.getByTitle("Coder: Inspect the input migration")).toBeTruthy();

    updateDelegationConversation({ delegationId: "delegate-chat-test", activity: "Reading InputService.cs" });
    expect(await screen.findByText(/Coder is working: Reading InputService.cs/)).toBeTruthy();
    expect(conversationId).toBeTruthy();
  });

  it("switches the active chat profile and loads that agent's assigned skills", async () => {
    const { container } = render(<Chat />);
    const agentSelect = await screen.findByLabelText("Chat as");
    fireEvent.change(agentSelect, { target: { value: "tutor" } });

    const input = screen.getByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Teach me a Polish greeting" } });
    fireEvent.click(container.querySelector(".send-btn"));

    await screen.findByText("Assistant reply");
    const request = streamChatMock.mock.calls.at(-1)[0];
    expect(request.messages[0].content).toContain("You are Tutor");
    expect(request.messages[0].content).toContain("Test instructions for polish-tutor");
    expect(request.messages[0].content).toContain("YOUR TOOLS (only these)");
    expect(request.messages[0].content).toContain("CONTEXT");
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem("agentic_os_conversations"));
      expect(stored?.[0]?.agentId).toBe("tutor");
    });
  });

  it("executes a scoped tool tag and feeds the result back for a final answer", async () => {
    streamChatMock.mockImplementationOnce(() => reply("Checking the projects.\n[[LIST: AIAccess/Projects]]"));
    streamChatMock.mockImplementationOnce(() => reply("Found the Blind Delivery project."));
    const { container } = render(<Chat />);
    const input = await screen.findByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "What projects exist?" } });
    fireEvent.click(container.querySelector(".send-btn"));

    expect(await screen.findByText("Found the Blind Delivery project.")).toBeTruthy();
    expect(container.textContent).not.toContain("[[LIST:");
    const followUp = streamChatMock.mock.calls.at(-1)[0];
    expect(JSON.stringify(followUp.messages)).toContain("TOOL RESULT (LIST)");
    expect(JSON.stringify(followUp.messages)).toContain("Blind Delivery");
  });

  it("feeds a full-length READ result back to the model", async () => {
    const fullDoc = `FULL_DOC_MARKER_${"y".repeat(20000)}`;
    fsRead.mockImplementation(async () => ({ path: "Projects/Blind Delivery/doc.md", content: fullDoc, truncated: false }));
    streamChatMock.mockImplementationOnce(() => reply("Reading.\n[[READ: Projects/Blind Delivery/doc.md]]"));
    streamChatMock.mockImplementationOnce(() => reply("Done."));
    const { container } = render(<Chat />);
    const input = await screen.findByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Read the document" } });
    fireEvent.click(container.querySelector(".send-btn"));

    expect(await screen.findByText("Done.")).toBeTruthy();
    const followUp = streamChatMock.mock.calls.at(-1)[0];
    expect(JSON.stringify(followUp.messages)).toContain(fullDoc);
    expect(followUp.maxTokens).toBe(32768);
  });

  it("loads every assigned skill without an eight-skill cap", async () => {
    const slugs = Array.from({ length: 10 }, (_, i) => `skill-${i + 1}`);
    localStorage.setItem("agentic_os_agent_settings_v2", JSON.stringify({ zazu: { skills: slugs } }));
    const { container } = render(<Chat />);
    const input = await screen.findByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Hello" } });
    fireEvent.click(container.querySelector(".send-btn"));
    await screen.findByText("Assistant reply");

    expect(readSkill).toHaveBeenCalledTimes(10);
    const request = streamChatMock.mock.calls.at(-1)[0];
    for (const slug of slugs) expect(request.messages[0].content).toContain(`### ${slug}`);
  });

  it("injects full skill content without truncation", async () => {
    const longContent = `LONG_SKILL_MARKER_${"x".repeat(20000)}`;
    readSkill.mockImplementation(async () => ({ name: "long-skill", content: longContent }));
    localStorage.setItem("agentic_os_agent_settings_v2", JSON.stringify({ zazu: { skills: ["long-skill"] } }));
    const { container } = render(<Chat />);
    const input = await screen.findByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Hello" } });
    fireEvent.click(container.querySelector(".send-btn"));
    await screen.findByText("Assistant reply");

    const request = streamChatMock.mock.calls.at(-1)[0];
    expect(request.messages[0].content).toContain(longContent);
  });

  it("does not execute a tool tag shown inside a code fence", async () => {
    const codeExample = "Here is the syntax:\n```\n[[LIST: AIAccess/Projects]]\n```";
    streamChatMock.mockImplementationOnce(() => reply(codeExample));
    const { container } = render(<Chat />);
    const input = await screen.findByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Show me the LIST syntax" } });
    fireEvent.click(container.querySelector(".send-btn"));

    expect(await screen.findByText(/Here is the syntax/)).toBeTruthy();
    expect(fsList).not.toHaveBeenCalled();
    expect(streamChatMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("[[LIST: AIAccess/Projects]]"); // kept as an example
  });

  it("generates only one image even when the model emits a second IMAGE tag", async () => {
    streamChatMock.mockImplementationOnce(() => reply("Creating the image.\n[[IMAGE: a red bicycle]]"));
    streamChatMock.mockImplementationOnce(() => reply("Let me also try.\n[[IMAGE: a blue bicycle]]"));
    streamChatMock.mockImplementationOnce(() => reply("Done - the image is in Vault/Images."));
    const { container } = render(<Chat />);
    const agentSelect = await screen.findByLabelText("Chat as");
    fireEvent.change(agentSelect, { target: { value: "artist" } });
    const input = screen.getByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Draw a bicycle" } });
    fireEvent.click(container.querySelector(".send-btn"));

    expect(await screen.findByText("Done - the image is in Vault/Images.")).toBeTruthy();
    expect(generateCloudImageMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the user message and renders the streamed response as an assistant message", async () => {
    const { container } = render(<Chat />);
    const input = await screen.findByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Hello" } });
    fireEvent.click(container.querySelector(".send-btn"));

    expect(await screen.findByText("Assistant reply")).toBeTruthy();
    expect(container.querySelector(".message-wrapper.user")?.textContent).toContain("Hello");
    expect(container.querySelectorAll(".message-wrapper.user")).toHaveLength(1);
    expect(container.querySelectorAll(".message-wrapper.agent")).toHaveLength(1);
  });

  it("persists both messages so a conversation can be resumed", async () => {
    const { container } = render(<Chat />);
    const input = await screen.findByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Remember this" } });
    fireEvent.click(container.querySelector(".send-btn"));

    await screen.findByText("Assistant reply");
    await waitFor(() => {
      const conversations = JSON.parse(localStorage.getItem("agentic_os_conversations"));
      expect(conversations[0].messages.map((message) => message.role)).toEqual(["user", "agent"]);
    });
  });

  it("cancels the provider request when Stop is pressed", async () => {
    const { container } = render(<Chat />);
    let requestSignal;
    streamChatMock.mockImplementation(({ signal }) => {
      requestSignal = signal;
      return (async function* () {
        yield "Starting…";
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
        throw new DOMException("Aborted", "AbortError");
      })();
    });
    const input = await screen.findByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Cancel this" } });
    fireEvent.click(container.querySelector(".send-btn"));
    // The Stop button appears before the async history is built; wait until
    // the provider stream actually starts so the abort assertion is meaningful.
    await waitFor(() => expect(requestSignal).toBeDefined());
    const stop = await screen.findByText("Stop");
    fireEvent.click(stop.closest("button"));
    expect(requestSignal.aborted).toBe(true);
  });

  it("sends image bytes as vision input without persisting the base64 preview", async () => {
    const { container } = render(<Chat />);
    const file = new File([new Uint8Array([137, 80, 78, 71])], "tiny.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Attach files"), { target: { files: [file] } });
    expect(await screen.findByText("tiny.png")).toBeTruthy();
    const input = screen.getByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Describe this image" } });
    fireEvent.click(container.querySelector(".send-btn"));
    await screen.findByText("Assistant reply");

    const sentMessages = streamChatMock.mock.calls.at(-1)[0].messages;
    expect(JSON.stringify(sentMessages)).toContain("image_url");
    expect(JSON.stringify(JSON.parse(localStorage.getItem("agentic_os_conversations")))).not.toContain("data:image/");
  });

  it("supports dropped text files and includes their content in the model request", async () => {
    const { container } = render(<Chat />);
    const file = new File(["The launch date is Tuesday."], "brief.txt", { type: "text/plain" });
    const inputArea = container.querySelector(".input-area");
    fireEvent.drop(inputArea, { dataTransfer: { files: [file] } });
    expect(await screen.findByText("brief.txt")).toBeTruthy();

    const input = screen.getByPlaceholderText("Message the agent...");
    fireEvent.change(input, { target: { value: "Summarize the attachment" } });
    fireEvent.click(container.querySelector(".send-btn"));
    await screen.findByText("Assistant reply");

    const sentMessages = streamChatMock.mock.calls.at(-1)[0].messages;
    expect(JSON.stringify(sentMessages)).toContain("The launch date is Tuesday.");
  });
});
