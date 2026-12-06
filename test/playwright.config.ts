import { defineConfig, devices } from "@playwright/test";

const PORT = 5179;
const BASE_URL = `http://localhost:${PORT}`;

/**
 * Playwright E2E configuration for Simple Sketch Book App.
 * Automatically starts the Vite dev server for sketch-app before running specs.
 */
export default defineConfig({
    testDir: "./specs",
    fullyParallel: false,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 1 : 0,
    workers: 1,
    timeout: 30_000,
    expect: {
        timeout: 10_000,
    },
    reporter: [["list"], ["html", { open: "never" }]],
    use: {
        baseURL: BASE_URL,
        trace: "on-first-retry",
        screenshot: "only-on-failure",
        acceptDownloads: true,
        launchOptions: {
            args: [
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader",
            ],
        },
    },
    projects: [
        {
            name: "chromium",
            use: {
                ...devices["Desktop Chrome"],
                viewport: { width: 1280, height: 800 },
                ...(process.env.PW_CHANNEL
                    ? { channel: process.env.PW_CHANNEL }
                    : {}),
            },
        },
    ],
    webServer: {
        command: `pnpm --dir ../sketch-app dev --port ${PORT} --strictPort`,
        url: BASE_URL,
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
    },
});
