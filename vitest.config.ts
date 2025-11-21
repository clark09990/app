
import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';
import path from 'path';

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    maxWorkers: 1,
    isolate: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      all: true,
      include: ['server/**', 'shared/**', 'client/src/**'],
      exclude: ['tests/**', 'node_modules/**']
    },
    projects: [
      {
        name: 'api',
        test: {
          environment: 'node',
          include: ['tests/**/*.test.ts', '!tests/**/*.test.tsx'],
        },
      },
      {
        name: 'components',
        test: {
          environment: 'jsdom',
          include: ['tests/**/*.test.tsx'],
        },
      },
    ],
  },
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, './shared'),
      '@server': path.resolve(__dirname, './server'),
      '@tests': path.resolve(__dirname, './tests'),
      '@': path.resolve(__dirname, './client/src'),
    },
  },
});
