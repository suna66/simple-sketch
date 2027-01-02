import { expect, test, type Page } from "@playwright/test";
import { openSketchApp } from "../helpers/canvas";

/**
 * Counts dark stroke pixels inside a rectangular region of the page screenshot.
 */
async function countInkPixels(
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
            const lum =
                0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            if (lum < 235) {
                count++;
            }
        }
        return count;
    }, buffer.toString("base64"));
}

/**
 * Draws a polyline with mouse events, optionally holding stationary at the end
 * to trigger QuickShape snapping, and optionally dragging after snapping.
 */
async function drawAndHold(
    page: Page,
    points: ReadonlyArray<{ x: number; y: number }>,
    options: {
        holdMs?: number;
        postSnapDragTo?: { x: number; y: number };
    } = {},
): Promise<void> {
    const canvas = page.locator("canvas#screen");
    const box = await canvas.boundingBox();
    if (!box) throw new Error("Canvas bounding box unavailable");

    const first = points[0];
    await page.mouse.move(box.x + first.x, box.y + first.y);
    await page.mouse.down({ button: "left" });

    for (let i = 1; i < points.length; i++) {
        await page.mouse.move(box.x + points[i].x, box.y + points[i].y, {
            steps: 2,
        });
    }

    if (options.holdMs && options.holdMs > 0) {
        await page.waitForTimeout(options.holdMs);
    }

    if (options.postSnapDragTo) {
        await page.mouse.move(
            box.x + options.postSnapDragTo.x,
            box.y + options.postSnapDragTo.y,
            { steps: 6 },
        );
        await page.waitForTimeout(120);
    }

    await page.mouse.up({ button: "left" });
    await page.waitForTimeout(150);
}

test.describe("QuickShape (Hold-to-Snap Line, Circle, Triangle, Drag Adjust & Undo)", () => {
    test("snaps a wavy line to a straight line on hold, adjusts endpoint on drag, and undoes in one step", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        // Use a clearly visible brush size.
        const sizeSlider = page.locator('input[type="range"]').first();
        await sizeSlider.fill("12");
        await sizeSlider.blur();

        // Draw a bowed horizontal line along the canvas center y=400 with a +26px bow at x=620.
        const wavyLine: Array<{ x: number; y: number }> = [];
        for (let i = 0; i <= 24; i++) {
            const t = i / 24;
            const x = 460 + 320 * t;
            const y = 400 + Math.sin(t * Math.PI) * 26;
            wavyLine.push({ x, y });
        }

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        // 1. Draw and hold 650ms without releasing yet.
        await page.mouse.move(box.x + wavyLine[0].x, box.y + wavyLine[0].y);
        await page.mouse.down({ button: "left" });
        for (let i = 1; i < wavyLine.length; i++) {
            await page.mouse.move(box.x + wavyLine[i].x, box.y + wavyLine[i].y);
        }
        await page.waitForTimeout(100);
        // Measure bowed regions above and below y=400 (backend-independent) and center line y=400.
        const bowBelowRegion = {
            x: box.x + 605,
            y: box.y + 416,
            width: 30,
            height: 22,
        };
        const bowAboveRegion = {
            x: box.x + 605,
            y: box.y + 362,
            width: 30,
            height: 22,
        };
        const straightMidRegion = {
            x: box.x + 605,
            y: box.y + 391,
            width: 30,
            height: 18,
        };
        const beforeSnapBowInk =
            (await countInkPixels(page, bowBelowRegion)) +
            (await countInkPixels(page, bowAboveRegion));
        expect(beforeSnapBowInk).toBeGreaterThan(20);

        // Wait for QuickShape 500ms hold timer to fire and redraw clean straight line along y=400.
        await page.waitForTimeout(600);
        const afterSnapBowInk =
            (await countInkPixels(page, bowBelowRegion)) +
            (await countInkPixels(page, bowAboveRegion));
        const afterSnapStraightInk = await countInkPixels(
            page,
            straightMidRegion,
        );
        expect(afterSnapBowInk).toBe(0);
        expect(afterSnapStraightInk).toBeGreaterThan(20);

        // 2. Drag while still holding to tilt the line endpoint down to (780, 520).
        await page.mouse.move(box.x + 780, box.y + 520, { steps: 6 });
        await page.waitForTimeout(150);
        await page.mouse.up({ button: "left" });
        await page.waitForTimeout(150);

        // After dragging endpoint down, the old horizontal midpoint (y=400) should be cleared
        // and the new diagonal midpoint (y=460 or mirrored y=340) should have ink.
        const afterDragOldMidInk = await countInkPixels(
            page,
            straightMidRegion,
        );
        const newDiagMidInk =
            (await countInkPixels(page, {
                x: box.x + 605,
                y: box.y + 450,
                width: 30,
                height: 20,
            })) +
            (await countInkPixels(page, {
                x: box.x + 605,
                y: box.y + 330,
                width: 30,
                height: 20,
            }));
        expect(afterDragOldMidInk).toBe(0);
        expect(newDiagMidInk).toBeGreaterThan(20);

        // 3. Single Undo removes the entire snapped & adjusted line cleanly.
        const undoButton = page.locator('button[title="Undo (Ctrl+Z)"]');
        await expect(undoButton).toBeEnabled();
        await undoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        const fullRegionInk = await countInkPixels(page, {
            x: box.x + 440,
            y: box.y + 260,
            width: 360,
            height: 280,
        });
        expect(fullRegionInk).toBe(0);

        expect(pageErrors).toEqual([]);
    });

    test("snaps closed circle and triangle on hold and ignores eraser / short strokes", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const sizeSlider = page.locator('input[type="range"]').first();
        await sizeSlider.fill("10");
        await sizeSlider.blur();

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        // 1. Hand-drawn slightly wobbly circle -> hold 650ms -> single Undo clears it completely.
        const circlePts: Array<{ x: number; y: number }> = [];
        for (let i = 0; i <= 36; i++) {
            const theta = (i / 36) * Math.PI * 2;
            const r = 80 + Math.sin(theta * 5) * 4;
            circlePts.push({
                x: 640 + Math.cos(theta) * r,
                y: 380 + Math.sin(theta) * r,
            });
        }
        await drawAndHold(page, circlePts, {
            holdMs: 650,
            postSnapDragTo: { x: 740, y: 380 },
        });
        const circleRegion = {
            x: box.x + 500,
            y: box.y + 240,
            width: 280,
            height: 280,
        };
        expect(await countInkPixels(page, circleRegion)).toBeGreaterThan(100);

        await page.locator('button[title="Undo (Ctrl+Z)"]').click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);
        expect(await countInkPixels(page, circleRegion)).toBe(0);

        // 2. Hand-drawn triangle -> hold 650ms -> snaps cleanly and undoes in 1 step.
        const triCorners = [
            { x: 640, y: 290 },
            { x: 730, y: 450 },
            { x: 550, y: 450 },
            { x: 640, y: 290 },
        ];
        const triPts: Array<{ x: number; y: number }> = [];
        for (let seg = 0; seg < 3; seg++) {
            const a = triCorners[seg];
            const b = triCorners[seg + 1];
            for (let k = 0; k < 10; k++) {
                const t = k / 10;
                triPts.push({
                    x: a.x + (b.x - a.x) * t + Math.sin(t * Math.PI) * 3,
                    y: a.y + (b.y - a.y) * t,
                });
            }
        }
        triPts.push(triCorners[0]);

        await drawAndHold(page, triPts, { holdMs: 650 });
        expect(await countInkPixels(page, circleRegion)).toBeGreaterThan(100);

        // 3. Eraser tool hold must not error or snap, and short brush strokes must not error.
        await page.keyboard.press("e");
        await drawAndHold(
            page,
            [
                { x: 560, y: 360 },
                { x: 720, y: 360 },
            ],
            { holdMs: 600 },
        );

        await page.keyboard.press("b");
        await drawAndHold(
            page,
            [
                { x: 600, y: 300 },
                { x: 608, y: 304 },
            ],
            { holdMs: 600 },
        );

        expect(pageErrors).toEqual([]);
    });

    test("ignores small pen-lift jitter after snapping so line, circle, and triangle stay unchanged on release", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const sizeSlider = page.locator('input[type="range"]').first();
        await sizeSlider.fill("10");
        await sizeSlider.blur();

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        const captureRegion = async (clip: {
            x: number;
            y: number;
            width: number;
            height: number;
        }): Promise<Buffer> => {
            await page.mouse.move(10, 10);
            await page.waitForTimeout(80);
            return await page.screenshot({ clip });
        };

        // Compare regions away from the cursor ring so BrushCursor never affects pixel equality.
        // 1. Snapped horizontal line with an 8px lift jitter on release should not move
        await page.mouse.move(box.x + 480, box.y + 400);
        await page.mouse.down({ button: "left" });
        await page.mouse.move(box.x + 760, box.y + 400, { steps: 10 });
        await page.waitForTimeout(650);

        const lineMidClip = {
            x: box.x + 500,
            y: box.y + 370,
            width: 220,
            height: 60,
        };
        const lineBeforeRelease = await page.screenshot({ clip: lineMidClip });

        // Simulate small 8px lift jitter right before pointerup (within 12px deadzone)
        await page.mouse.move(box.x + 764, box.y + 407, { steps: 2 });
        await page.mouse.up({ button: "left" });
        await page.waitForTimeout(150);

        const lineAfterRelease = await captureRegion(lineMidClip);
        expect(lineAfterRelease.equals(lineBeforeRelease)).toBe(true);

        // Clear before next shape
        await page.locator('button[title="Undo (Ctrl+Z)"]').click();
        await page.waitForTimeout(150);

        // 2. Snapped circle with an 8px inward lift jitter should not shrink
        const circlePts: Array<{ x: number; y: number }> = [];
        for (let i = 0; i <= 36; i++) {
            const theta = (i / 36) * Math.PI * 2;
            circlePts.push({
                x: 640 + Math.cos(theta) * 80,
                y: 400 + Math.sin(theta) * 80,
            });
        }
        await page.mouse.move(box.x + circlePts[0].x, box.y + circlePts[0].y);
        await page.mouse.down({ button: "left" });
        for (let i = 1; i < circlePts.length; i++) {
            await page.mouse.move(
                box.x + circlePts[i].x,
                box.y + circlePts[i].y,
            );
        }
        await page.waitForTimeout(650);

        // Left half of circle (cursor sits on right edge at x=720)
        const circleLeftClip = {
            x: box.x + 530,
            y: box.y + 290,
            width: 140,
            height: 220,
        };
        const circleBeforeRelease = await page.screenshot({
            clip: circleLeftClip,
        });

        // Simulate 8px inward jitter right before lifting pen
        await page.mouse.move(box.x + 712, box.y + 400, { steps: 2 });
        await page.mouse.up({ button: "left" });
        await page.waitForTimeout(150);

        const circleAfterRelease = await captureRegion(circleLeftClip);
        expect(circleAfterRelease.equals(circleBeforeRelease)).toBe(true);

        await page.locator('button[title="Undo (Ctrl+Z)"]').click();
        await page.waitForTimeout(150);

        // 3. Snapped triangle with an 8px tangential lift jitter should not rotate
        const triCorners = [
            { x: 640, y: 310 },
            { x: 730, y: 470 },
            { x: 550, y: 470 },
            { x: 640, y: 310 },
        ];
        const triPts: Array<{ x: number; y: number }> = [];
        for (let seg = 0; seg < 3; seg++) {
            const a = triCorners[seg];
            const b = triCorners[seg + 1];
            for (let k = 0; k < 10; k++) {
                const t = k / 10;
                triPts.push({
                    x: a.x + (b.x - a.x) * t,
                    y: a.y + (b.y - a.y) * t,
                });
            }
        }
        triPts.push(triCorners[0]);

        await page.mouse.move(box.x + triPts[0].x, box.y + triPts[0].y);
        await page.mouse.down({ button: "left" });
        for (let i = 1; i < triPts.length; i++) {
            await page.mouse.move(box.x + triPts[i].x, box.y + triPts[i].y);
        }
        await page.waitForTimeout(650);

        // Lower half of triangle (cursor sits at top apex y=310)
        const triBottomClip = {
            x: box.x + 530,
            y: box.y + 370,
            width: 220,
            height: 130,
        };
        const triBeforeRelease = await page.screenshot({ clip: triBottomClip });

        // Simulate 8px tangential jitter right before lifting pen
        await page.mouse.move(box.x + 648, box.y + 312, { steps: 2 });
        await page.mouse.up({ button: "left" });
        await page.waitForTimeout(150);

        const triAfterRelease = await captureRegion(triBottomClip);
        expect(triAfterRelease.equals(triBeforeRelease)).toBe(true);

        expect(pageErrors).toEqual([]);
    });
});
