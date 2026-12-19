// Minimal stand-in for @deepseek-ai/dsh-tools so L1 tests can import the real
// index.mjs without installing the host package. defineTool returns its input.
export const defineTool = tool => tool
