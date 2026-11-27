import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'

// Meme Clipper 2–5 (appSlot.js) each get their own page at /rN/, naming their own manifest, so
// Chrome installs each one as a separate app that always opens under its own address.
const APP_SLOTS = [2, 3, 4, 5]
function appSlotPages() {
  let outDir = 'dist'
  return {
    name: 'app-slot-pages',
    apply: 'build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir) },
    closeBundle() {
      const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')
      for (const slot of APP_SLOTS) {
        const page = html
          .replace('href="/manifest.webmanifest"', `href="/manifest-${slot}.webmanifest"`)
          .replace('<title>Meme Clipper</title>', `<title>Meme Clipper ${slot}</title>`)
        if (!page.includes(`manifest-${slot}.webmanifest`)) throw new Error('app-slot-pages: manifest link not found in index.html')
        fs.mkdirSync(path.join(outDir, `r${slot}`), { recursive: true })
        fs.writeFileSync(path.join(outDir, `r${slot}`, 'index.html'), page)
      }
    },
  }
}

// Vercel sets VERCEL_GIT_COMMIT_SHA at build time. Shown in the Admin panel so
// it's easy to tell whether a device is running the latest deploy.
export default defineConfig({
  base: '/reclipper-app/',
  server: { port: 5173, strictPort: true },
  plugins: [appSlotPages()],
  // jassub (live subtitle preview) finds its worker and wasm with new URL(..., import.meta.url): it must not be pre-bundled.
  optimizeDeps: { exclude: ['jassub'], include: ['jassub > throughput', 'jassub > abslink', 'jassub > rvfc-polyfill', 'jassub > lfa-ponyfill'] },
  define: {
    __APP_BUILD__: JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA || 'dev').slice(0, 7)),
  },
})
