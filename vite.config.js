import { defineConfig, configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Agents' git worktrees live under .claude/; do not watch or serve them.
    watch: { ignored: ['**/.claude/**'] },
  },
  test: {
    exclude: [...configDefaults.exclude, '.claude/**'],
  },
})
