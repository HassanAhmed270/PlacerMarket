import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

function criticalFontPreload() {
  const fontNames = [
    'dm-sans-latin-wght-normal',
    'playfair-display-latin-wght-normal',
  ]

  return {
    name: 'critical-font-preload',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const html = bundle['index.html']
      if (!html || html.type !== 'asset') {
        throw new Error('Could not find the emitted index.html for critical font preloads.')
      }

      const fontAssets = fontNames.map((fontName) => {
        const asset = Object.values(bundle).find((output) => (
          output.type === 'asset'
          && output.fileName.startsWith(`assets/${fontName}-`)
          && output.fileName.endsWith('.woff2')
        ))
        if (!asset) throw new Error(`Could not find emitted font asset for ${fontName}.`)
        return asset.fileName
      })

      const preloads = fontAssets
        .map((fileName) => `<link rel="preload" href="/${fileName}" as="font" type="font/woff2" crossorigin>`)
        .join('\n  ')
      html.source = html.source.toString().replace('</head>', `  ${preloads}\n  </head>`)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), criticalFontPreload()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  build: {
    sourcemap: false,
    manifest: true,
  },
}))
