/* ==========================================================================
   Agentic OS — shared chat-message helpers
   Used by both the browser client and the proxy server. Kept free of React
   and Node-only imports so the server can import it directly.
  ========================================================================== */

// Multipart messages carry images as OpenAI-style parts:
//   { type: "image_url", image_url: { url: "data:image/png;base64,..." } }
// Image-bearing turns must only be routed to vision-capable models: Ollama
// rejects image input for text-only models with
//   "image input is not supported - hint: ... you may need to provide the mmproj"
export function messagesHaveImages(messages) {
  return Array.isArray(messages) && messages.some((message) =>
    Array.isArray(message?.content) && message.content.some((part) =>
      part?.type === "image_url" &&
      typeof part.image_url?.url === "string" &&
      part.image_url.url.length > 0
    )
  );
}
