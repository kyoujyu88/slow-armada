import { defineConfig } from "vite";

export default defineConfig({
  // itch.io などのサブフォルダに置いても動くよう、相対パスで出力する
  base: "./",
  // three.js だけで 500kB ほどあるので、警告の目安を少し上げておく
  build: { chunkSizeWarningLimit: 800 },
});
