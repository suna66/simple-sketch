import { expect, test, type Page } from "@playwright/test";
import { openSketchApp } from "../helpers/canvas";

/**
 * Dispatches synthetic PointerEvents with configurable pointerType, pressure, and tilt.
 */
async function drawStylusStroke(
    page: Page,
    options: {
        startX: number;
        startY: number;
        endX: number;
        endY: number;
        pointerType: "pen" | "touch";
        pressure?: number;
        tiltX: number;
        tiltY: number;
        steps?: number;
    },
): Promise<void> {
    await page.evaluate((opts) => {
        const canvas = document.querySelector("canvas#screen");
        if (!canvas) throw new Error("canvas#screen not found");
        const rect = canvas.getBoundingClientRect();
        const steps = opts.steps ?? 10;

        const dispatch = (
            type: "pointerdown" | "pointermove" | "pointerup",
            x: number,
            y: number,
            buttons: number,
        ) => {
            canvas.dispatchEvent(
                new PointerEvent(type, {
                    pointerId: 1,
                    pointerType: opts.pointerType,
                    isPrimary: true,
                    button: 0,
                    buttons,
                    clientX: rect.left + x,
                    clientY: rect.top + y,
                    pressure: opts.pressure ?? 0.8,
                    tiltX: opts.tiltX,
                    tiltY: opts.tiltY,
                    bubbles: true,
                    cancelable: true,
                }),
            );
        };

        dispatch("pointerdown", opts.startX, opts.startY, 1);
        for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const x = opts.startX + (opts.endX - opts.startX) * t;
            const y = opts.startY + (opts.endY - opts.startY) * t;
            dispatch("pointermove", x, y, 1);
        }
        dispatch("pointerup", opts.endX, opts.endY, 0);
    }, options);
}

/**
 * Counts dark stroke pixels inside a vertical region of the canvas screenshot PNG.
 */
async function countInkPixelsInRegion(
    page: Page,
    clip: { x: number; y: number; width: number; height: number },
): Promise<number> {
    const buffer = await page.screenshot({ clip });
    return await page.evaluate(async (pngBase64) => {
        const binary = atob(pngBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        const bitmap = await createImageBitmap(
            new Blob([bytes], { type: "image/png" }),
        );
        const off = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = off.getContext("2d");
        if (!ctx) {
            bitmap.close();
            return 0;
        }
        ctx.drawImage(bitmap, 0, 0);
        const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
        bitmap.close();

        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            if (lum < 235) {
                count++;
            }
        }
        return count;
    }, buffer.toString("base64"));
}

test.describe("Pencil Tilt Shading (Stylus Anisotropic Width & Safeguards)", () => {
    test("draws wider strokes when tilted and ignores tilt for touch or invalid values", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        // Increase pencil size so stroke width difference is clearly measurable.
        const sizeSlider = page.locator('input[type="range"]').first();
        await sizeSlider.fill("24");
        await sizeSlider.blur();
        await expect(page.getByText("24px")).toBeVisible();

        const region = { x: 520, y: 260, width: 240, height: 220 };

        // 1. Upright stylus stroke (tiltX = 0, tiltY = 0)
        await drawStylusStroke(page, {
            startX: 640,
            startY: 280,
            endX: 640,
            endY: 460,
            pointerType: "pen",
            pressure: 0.9,
            tiltX: 0,
            tiltY: 0,
        });
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeEnabled();
        await page.waitForTimeout(200);
        const uprightInk = await countInkPixelsInRegion(page, region);

        // Clear canvas and draw tilted stroke (tiltX = 65, perpendicular to vertical stroke).
        await page.locator('button[title="Clear Canvas"]').click();
        await page.waitForTimeout(150);

        await drawStylusStroke(page, {
            startX: 640,
            startY: 280,
            endX: 640,
            endY: 460,
            pointerType: "pen",
            pressure: 0.9,
            tiltX: 65,
            tiltY: 0,
        });
        await page.waitForTimeout(200);
        const tiltedInk = await countInkPixelsInRegion(page, region);

        expect(uprightInk).toBeGreaterThan(0);
        expect(tiltedInk).toBeGreaterThan(uprightInk * 1.25);

        // 2. Touch input with non-zero tilt must be ignored (same width as upright).
        await page.locator('button[title="Clear Canvas"]').click();
        await page.waitForTimeout(150);
        await drawStylusStroke(page, {
            startX: 640,
            startY: 280,
            endX: 640,
            endY: 460,
            pointerType: "touch",
            pressure: 0.9,
            tiltX: 65,
            tiltY: 0,
        });
        await page.waitForTimeout(200);
        const touchInk = await countInkPixelsInRegion(page, region);
        expect(touchInk).toBeLessThan(tiltedInk);

        // 3. Invalid tilt values (NaN / 999) and rotated/flipped canvas must not crash.
        await page.keyboard.press("r");
        await page.keyboard.press("h");
        await drawStylusStroke(page, {
            startX: 560,
            startY: 320,
            endX: 700,
            endY: 420,
            pointerType: "pen",
            pressure: 0.8,
            tiltX: Number.NaN,
            tiltY: 999,
        });
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeEnabled();

        expect(pageErrors).toEqual([]);
    });
});
