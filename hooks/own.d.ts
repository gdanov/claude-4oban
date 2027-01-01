declare module 'claude-code' {
  interface McpToolInputs {
    /** The tool this plugin registers and answers. */
    'mcp__4oban__closing_check': { draft?: string; disputes?: { rule?: string; reason?: string }[] }
    /** The tool the agent compacts the conversation with. */
    'mcp__4oban__compact': { keep?: string; next?: string }
  }
  interface PluginComponents {
    /** The row that shows a held message the user would have missed. */
    '4oban': { held: { text: string } }
  }
}
