import { defineConfig } from 'vite';
export default defineConfig({ root: 'frontend', server: { proxy: { '/api': 'http://localhost:3000' } }, build: { outDir: '../dist-ui', emptyOutDir: true } });
