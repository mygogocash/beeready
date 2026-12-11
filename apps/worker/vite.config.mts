import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
	// The Worker's static assets are the Expo web export. Vite copies publicDir
	// into its client build output, which cf deploys as the Worker's assets.
	publicDir: "../app/dist",
	plugins: [cloudflare()],
});
