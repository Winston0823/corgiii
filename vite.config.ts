/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: { assetsDir: 'build', target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 2500 },
  server: { host: true, port: 5173 },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/physics/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
  },
});
