import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'adplug-wasm-rewrite',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          // Jeigu užklausa ieško adplug.wasm failo (nesvarbu, kokiame kelyje)
          if (req.url && req.url.includes('adplug.wasm')) {
            // Priverstinai nustatome teisingą MIME tipą, kurio reikalauja naršyklė
            res.setHeader('Content-Type', 'application/wasm');
            
            // Nukreipiame Vite ieškoti failo tiksliame public aplanke
            req.url = '/adplug/adplug.wasm';
          }
          next();
        });
      }
    }
  ]
})