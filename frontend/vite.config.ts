import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type ProxyOptions } from 'vite'

export default defineConfig(({ mode }) => {
  // The backend needs an X-API-Key on every /api request. Rather than making people paste a
  // server secret into the browser, the dev/preview server adds it while forwarding requests.
  // It reads FORGEAPI_API_KEY, else the first key in API_KEYS, from the repo-root .env (or
  // this folder's .env). Neither is a VITE_* variable, so the key never reaches the bundle.
  const env = {
    ...loadEnv(mode, path.resolve(__dirname, '..'), ''),
    ...loadEnv(mode, __dirname, ''),
  }
  const serverKey = (env.FORGEAPI_API_KEY || env.API_KEYS?.split(',')[0] || '').trim()
  const target = env.FORGEAPI_API_URL || 'http://localhost:8000'

  const forward: ProxyOptions = {
    target,
    configure(proxy) {
      proxy.on('proxyReq', (req) => {
        // A key typed into Settings (sent by the browser) wins over the server's own.
        if (serverKey && !req.getHeader('x-api-key')) req.setHeader('X-API-Key', serverKey)
      })
    },
  }
  const proxy = { '/api': forward, '/health': target, '/ready': target }

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': path.resolve(__dirname, './src') },
    },
    // Same-origin: the browser talks to Vite, Vite forwards to the API.
    server: { port: 5173, proxy },
    preview: { port: 4173, proxy },
  }
})
