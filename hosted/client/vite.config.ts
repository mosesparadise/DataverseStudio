import { defineConfig } from 'vite'

// This bundle always executes in a browser. Fluent's React Server Components
// markers have no meaning here. Preserve all other bundler diagnostics.
export default defineConfig({
  build: {
    rolldownOptions: {
      onwarn(warning, warn) {
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE' &&
            warning.message.includes('use client') && (warning.message.includes('@fluentui/') || warning.message.includes('@griffel/'))) return
        warn(warning)
      }
    }
  }
})
