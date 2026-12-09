import { expect, test } from "@playwright/test";
import { openSketchApp } from "../helpers/canvas";

test.describe("Canvas View Controls (Zoom, Rotate, Flip, Reset, Wheel)", () => {
    test("applies startup auto-zoom and responds to zoom, rotate, flip, and reset controls", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const zoomOutButton = page.locator('button[title="Zoom out"]');
        const zoomInButton = page.locator('button[title="Zoom in"]');
        const flipButton = page.locator('button[title="Flip (H)"]');
        const rotateLeftButton = page.locator(
            'button[title="Rotate Left(Shift+R)"]',
        );
        const rotateRightButton = page.locator(
            'button[title="Rotate Right(R)"]',
        );

        const zoomReadout = page.locator("span", { hasText: /^\d+%$/ }).first();
        const angleReadout = page
            .locator("span", { hasText: /^-?\d+°$/ })
            .first();

        // Startup auto-zoom fits 1697px document height into 800px viewport (~47%).
        await expect(zoomReadout).not.toHaveText("100%");
        const initialZoomText = await zoomReadout.textContent();
        const initialZoom = Number.parseInt(initialZoomText ?? "0", 10);

        // Zoom in increases percentage; zoom out decreases it.
        await zoomInButton.click();
        await expect(async () => {
            const next = Number.parseInt(
                (await zoomReadout.textContent()) ?? "0",
                10,
            );
            expect(next).toBeGreaterThan(initialZoom);
        }).toPass();

        await zoomOutButton.click();
        await expect(zoomReadout).toHaveText(`${initialZoom}%`);

        // Rotate right (+15 deg) and left (-15 deg).
        await expect(angleReadout).toHaveText("0°");
        await rotateRightButton.click();
        await expect(angleReadout).toHaveText("15°");

        await rotateLeftButton.click();
        await expect(angleReadout).toHaveText("0°");

        // Horizontal flip highlights button with active sky-600 background.
        await expect(flipButton).not.toHaveClass(/\bbg-sky-600\b/);
        await flipButton.click();
        await expect(flipButton).toHaveClass(/\bbg-sky-600\b/);

        // Reset view button is removed from toolbar; keyboard shortcut '0' remains active.
        await expect(
            page.locator('button[title="Reset View (0)"]'),
        ).toHaveCount(0);

        // Rotate right, then reset via '0' shortcut.
        await rotateRightButton.click();
        await page.keyboard.press("0");
        await expect(zoomReadout).toHaveText("100%");
        await expect(angleReadout).toHaveText("0°");
        await expect(flipButton).not.toHaveClass(/\bbg-sky-600\b/);

        expect(pageErrors).toEqual([]);
    });

    test("supports keyboard shortcuts and wheel zoom for view transforms", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const flipButton = page.locator('button[title="Flip (H)"]');
        const zoomReadout = page.locator("span", { hasText: /^\d+%$/ }).first();
        const angleReadout = page
            .locator("span", { hasText: /^-?\d+°$/ })
            .first();

        // Reset first to have a deterministic 100% / 0° baseline.
        await page.keyboard.press("0");
        await expect(zoomReadout).toHaveText("100%");
        await expect(angleReadout).toHaveText("0°");

        // Keyboard rotation (R / Shift+R) and flip (H).
        await page.keyboard.press("r");
        await expect(angleReadout).toHaveText("15°");

        await page.keyboard.press("Shift+R");
        await expect(angleReadout).toHaveText("0°");

        await page.keyboard.press("h");
        await expect(flipButton).toHaveClass(/\bbg-sky-600\b/);

        // Wheel zoom on the canvas center.
        await page.mouse.move(640, 400);
        await page.mouse.wheel(0, -120);
        await expect(async () => {
            const zoomed = Number.parseInt(
                (await zoomReadout.textContent()) ?? "0",
                10,
            );
            expect(zoomed).toBeGreaterThan(100);
        }).toPass();

        // '0' resets everything back to default.
        await page.keyboard.press("0");
        await expect(zoomReadout).toHaveText("100%");
        await expect(flipButton).not.toHaveClass(/\bbg-sky-600\b/);

        expect(pageErrors).toEqual([]);
    });
});
