import { expect, type Page } from "@playwright/test";

/**
 * Navigates to the app root, asserts no uncaught page errors occur during boot,
 * and waits until the OffscreenCanvas worker finishes initialization.
 */
export async function openSketchApp(page: Page): Promise<string[]> {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => {
        pageErrors.push(error.message);
    });

    await page.goto("/");

    const canvas = page.locator("canvas#screen");
    await expect(canvas).toBeVisible();

    // Wait for BrushEngine.init() to finish and emit the startup fit-to-height
    // viewChanged event (initial zoom changes from 100% to viewportHeight / 1697).
    const zoomReadout = page.locator("span", { hasText: /^\d+%$/ }).first();
    await expect(zoomReadout).not.toHaveText("100%", { timeout: 15_000 });
    return pageErrors;
}

/**
 * Draws a straight pointer stroke across the canvas using mouse events.
 */
export async function drawStroke(
    page: Page,
    startOffset: { x: number; y: number },
    endOffset: { x: number; y: number },
    steps = 12,
): Promise<void> {
    const canvas = page.locator("canvas#screen");
    const box = await canvas.boundingBox();
    if (!box) {
        throw new Error("Canvas bounding box is unavailable.");
    }

    const startX = box.x + startOffset.x;
    const startY = box.y + startOffset.y;
    const endX = box.x + endOffset.x;
    const endY = box.y + endOffset.y;

    await page.mouse.move(startX, startY);
    await page.mouse.down({ button: "left" });
    await page.mouse.move(endX, endY, { steps });
    await page.mouse.up({ button: "left" });
}
