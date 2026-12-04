import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Served from https://jassyq.github.io/tft-backseat/app/
export default defineConfig({
  base: '/tft-backseat/app/',
  plugins: [react()],
  test: { include: ['tests/**/*.test.ts', 'src/**/*.test.ts'] },
})
