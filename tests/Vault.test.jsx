// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

const { fsListMock, fsReadMock, fsWriteMock } = vi.hoisted(() => ({
  fsListMock: vi.fn(),
  fsReadMock: vi.fn(),
  fsWriteMock: vi.fn(),
}));

vi.mock("../src/utils/api", () => ({
  fsList: (...args) => fsListMock(...args),
  fsRead: (...args) => fsReadMock(...args),
  fsWrite: (...args) => fsWriteMock(...args),
  fsSearch: vi.fn(async () => ({ results: [] })),
  fsRawUrl: (file) => `/raw/${file}`,
}));
vi.mock("../src/components/ResizeHandle.jsx", () => ({ default: () => null }));

import Vault from "../src/components/Vault.jsx";

beforeEach(() => {
  fsListMock.mockReset();
  fsReadMock.mockReset();
  fsWriteMock.mockReset();
  fsReadMock.mockResolvedValue({ content: "# Existing note", size: 15 });
  fsWriteMock.mockResolvedValue({ ok: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Vault folder navigation", () => {
  it("does not preview previous-folder entries under the newly selected path", async () => {
    fsListMock.mockImplementation((folder) => {
      if (folder === "Vault") {
        return Promise.resolve({ entries: [
          { name: "old-folder-note.md", type: "file", size: 15 },
          { name: "Notes", type: "dir" },
        ] });
      }
      // Leave the destination request pending so stale entries remain present,
      // reproducing the race that previously generated false 404 requests.
      return new Promise(() => {});
    });

    const { container } = render(<Vault />);
    await waitFor(() => expect(container.querySelector(".vault-folder-chip")).toBeTruthy());
    const folder = container.querySelector(".vault-folder-chip");
    await waitFor(() => expect(fsReadMock).toHaveBeenCalledWith("Vault/old-folder-note.md"));

    fsReadMock.mockClear();
    fireEvent.click(folder);

    await waitFor(() => expect(fsListMock).toHaveBeenCalledWith("Vault/Notes"));
    expect(fsReadMock).not.toHaveBeenCalledWith("Vault/Notes/old-folder-note.md");
  });
});

describe("Vault Markdown editor", () => {
  async function renderAndOpen(entries) {
    fsListMock.mockResolvedValue({ entries });
    const view = render(<Vault />);
    const card = await waitFor(() => {
      const el = view.container.querySelector(".vault-card");
      expect(el).toBeTruthy();
      return el;
    });
    fireEvent.click(card);
    return view;
  }

  it("edits a note and saves the Markdown through the write API", async () => {
    const { container } = await renderAndOpen([{ name: "note.md", type: "file", size: 15 }]);
    await waitFor(() => expect(container.querySelector(".vault-doc")).toBeTruthy());

    const edit = await waitFor(() => {
      const btn = container.querySelector('[title="Edit Markdown"]');
      expect(btn).toBeTruthy();
      return btn;
    });
    fireEvent.click(edit);

    const editor = container.querySelector("textarea.vault-editor");
    expect(editor).toBeTruthy();
    expect(editor.value).toBe("# Existing note");
    fireEvent.change(editor, { target: { value: "# Updated note" } });
    fireEvent.click(container.querySelector('[title="Save (Ctrl+S)"]'));

    await waitFor(() => expect(fsWriteMock).toHaveBeenCalledWith("Vault/note.md", "# Updated note", "scriber"));
    await waitFor(() => expect(container.querySelector(".vault-doc")).toBeTruthy());
    expect(container.querySelector("textarea.vault-editor")).toBeNull();
  });

  it("edits an HTML file and saves it through the write API", async () => {
    fsReadMock.mockResolvedValue({ content: "<h1>Old</h1>", size: 11, truncated: false });
    const { container } = await renderAndOpen([{ name: "page.html", type: "file", size: 11 }]);
    await waitFor(() => expect(container.querySelector(".vault-html-frame")).toBeTruthy());

    const edit = await waitFor(() => {
      const btn = container.querySelector('[title="Edit HTML"]');
      expect(btn).toBeTruthy();
      return btn;
    });
    fireEvent.click(edit);

    const editor = container.querySelector("textarea.vault-editor");
    expect(editor).toBeTruthy();
    expect(editor.value).toBe("<h1>Old</h1>");
    fireEvent.change(editor, { target: { value: "<h1>New</h1>" } });
    fireEvent.click(container.querySelector('[title="Save (Ctrl+S)"]'));

    await waitFor(() => expect(fsWriteMock).toHaveBeenCalledWith("Vault/page.html", "<h1>New</h1>", "scriber"));
    await waitFor(() => expect(container.querySelector(".vault-html-frame")).toBeTruthy());
    expect(container.querySelector("textarea.vault-editor")).toBeNull();
  });

  it("does not offer editing for code files or truncated notes", async () => {
    const first = await renderAndOpen([{ name: "data.json", type: "file", size: 10 }]);
    await waitFor(() => expect(first.container.querySelector(".vault-code")).toBeTruthy());
    expect(first.container.querySelector('[title="Edit Markdown"]')).toBeNull();
    first.unmount();

    fsReadMock.mockResolvedValue({ content: "# Huge", size: 90000, truncated: true });
    const second = await renderAndOpen([{ name: "note.md", type: "file", size: 15 }]);
    await waitFor(() => expect(second.container.querySelector(".vault-doc")).toBeTruthy());
    expect(second.container.querySelector('[title="Edit Markdown"]')).toBeNull();
    expect(second.container.querySelector(".vault-reader-meta-row .warn").textContent).toContain("60 KB");
  });

  it("discards unsaved edits on Cancel", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { container } = await renderAndOpen([{ name: "note.md", type: "file", size: 15 }]);
    await waitFor(() => expect(container.querySelector(".vault-doc")).toBeTruthy());

    fireEvent.click(container.querySelector('[title="Edit Markdown"]'));
    fireEvent.change(container.querySelector("textarea.vault-editor"), { target: { value: "# Throwaway" } });
    fireEvent.click(container.querySelector('[title="Cancel (Esc)"]'));

    await waitFor(() => expect(container.querySelector(".vault-doc")).toBeTruthy());
    expect(container.querySelector("textarea.vault-editor")).toBeNull();
    expect(fsWriteMock).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes?");
  });
});
