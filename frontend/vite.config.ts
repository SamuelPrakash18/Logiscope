import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'charts', test: /node_modules[\\/](?:recharts|d3-[^\\/]+)[\\/]/, priority: 10 },
            { name: 'maps', test: /node_modules[\\/](?:leaflet|react-leaflet|@react-leaflet)[\\/]/, priority: 10 },
            { name: 'react-vendor', test: /node_modules[\\/](?:react|react-dom|scheduler|react-router-dom|@remix-run)[\\/]/, priority: 9 },
            { name: 'vendor', test: /node_modules[\\/]/, priority: 1, minSize: 80 * 1024 },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    css: true,
  },
})
