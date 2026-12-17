import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

const api = process.env.API_URL ?? 'http://localhost:8787';
export default defineConfig({
  plugins: [sveltekit()],
  server: {
    proxy: {
      '/api': api,
      '/admin/v1': api,
      '/ws': { target: api.replace('http', 'ws'), ws: true },
    },
  },
});
