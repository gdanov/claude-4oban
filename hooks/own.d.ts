declare module 'claude-code' {
  interface McpToolInputs {
    /** The tool this plugin registers and answers. */
    'mcp__4oban__closing_check': { draft?: string; disputes?: { rule?: string; reason?: string }[] }
    /** The tool that lets changes through. */
    'mcp__4oban__before_change': { order?: string; plan?: string; change?: string }
  }
  interface PluginComponents {
    /** The row that shows a held message the user would have missed. */
    '4oban': { held: { text: string } }
  }
}
