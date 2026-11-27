import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  // Don't watch the test data folder or the Rust project: on Windows a watched folder can't be
  // renamed, which breaks the app's own folder moves (Java runtimes, server setup) in dev.
  server: { port: 5180, strictPort: true, watch: { ignored: ["**/.testdata/**", "**/src-tauri/**"] } },
});
