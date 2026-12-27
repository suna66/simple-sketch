import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Serves `public/plugins/*.zip` and generated `index.json` under `/assets/plugin/`
 * in dev mode and emits them under `dist/assets/plugin/` during production builds.
 */
function builtinPluginsAssetPlugin(): Plugin {
    const publicPluginDir = path.resolve(__dirname, "public", "plugins");
    const distDir = path.resolve(__dirname, "dist");
    const listZipFiles = (): string[] => {
        if (!fs.existsSync(publicPluginDir)) return [];
        return fs
            .readdirSync(publicPluginDir)
            .filter((name) => name.endsWith(".zip"))
            .sort();
    };

    return {
        name: "builtin-plugins-asset",
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const reqPath = req.url?.split("?")[0] ?? "";
                if (reqPath === "/assets/plugin/index.json") {
                    const files = listZipFiles();
                    res.setHeader("Content-Type", "application/json");
                    res.end(JSON.stringify({ files }));
                    return;
                }
                if (
                    reqPath.startsWith("/assets/plugin/") &&
                    reqPath.endsWith(".zip")
                ) {
                    const fileName = path.posix.basename(reqPath);
                    const filePath = path.join(publicPluginDir, fileName);
                    if (fs.existsSync(filePath)) {
                        res.setHeader("Content-Type", "application/zip");
                        res.end(fs.readFileSync(filePath));
                        return;
                    }
                }
                next();
            });
        },
        generateBundle() {
            const files = listZipFiles();
            for (const fileName of files) {
                const filePath = path.join(publicPluginDir, fileName);
                this.emitFile({
                    type: "asset",
                    fileName: `assets/plugin/${fileName}`,
                    source: fs.readFileSync(filePath),
                });
            }
            this.emitFile({
                type: "asset",
                fileName: "assets/plugin/index.json",
                source: JSON.stringify({ files }),
            });
        },
        closeBundle() {
            const redundantDir = path.join(distDir, "plugins");
            if (fs.existsSync(redundantDir)) {
                fs.rmSync(redundantDir, { recursive: true, force: true });
            }
        },
    };
}

/**
 * Injects the google-site-verification meta tag into index.html when
 * VITE_GOOGLE_SITE_VERIFICATION is provided in the build environment.
 */
function googleSiteVerificationPlugin(token?: string): Plugin {
    const trimmed = token?.trim();
    return {
        name: "google-site-verification",
        transformIndexHtml() {
            if (!trimmed) return [];
            return [
                {
                    tag: "meta",
                    attrs: {
                        name: "google-site-verification",
                        content: trimmed,
                    },
                    injectTo: "head",
                },
            ];
        },
    };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
    const rootEnv = loadEnv(mode, path.resolve(__dirname, ".."), "");
    const appEnv = loadEnv(mode, __dirname, "");
    const siteVerification =
        appEnv.VITE_GOOGLE_SITE_VERIFICATION ||
        rootEnv.VITE_GOOGLE_SITE_VERIFICATION;

    return {
        plugins: [
            builtinPluginsAssetPlugin(),
            googleSiteVerificationPlugin(siteVerification),
            react(),
            tailwindcss(),
            VitePWA({
                registerType: "autoUpdate",
                devOptions: {
                    enabled: true,
                },
                includeAssets: ["favicon.svg", "icons.svg"],
                manifest: {
                    name: "Simple Sketch Book App",
                    short_name: "SimpleSketch",
                    description: "Simple sketch book application",
                    theme_color: "#222226",
                    background_color: "#222226",
                    display: "standalone",
                    start_url: "/",
                    icons: [
                        {
                            src: "icon-192x192.png",
                            sizes: "192x192",
                            type: "image/png",
                            purpose: "any",
                        },
                        {
                            src: "icon-512x512.png",
                            sizes: "512x512",
                            type: "image/png",
                            purpose: "any",
                        },
                    ],
                },
                workbox: {
                    globPatterns: [
                        "**/*.{js,css,html,ico,png,svg,woff2,json,zip}",
                    ],
                    navigateFallback: "index.html",
                },
            }),
        ],
        build: {
            minify: "terser",
            terserOptions: {
                compress: {
                    drop_console: true,
                    drop_debugger: true,
                },
            },
        },
    };
});
