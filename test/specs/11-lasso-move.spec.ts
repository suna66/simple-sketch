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
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            // Ignore sky-blue lasso outline (#0ea5e9) and count dark charcoal ink only
            const isBlueOutline = b > r + 40 && b > 160;
            if (isBlueOutline) continue;
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            if (lum < 225) {
                count++;
            }
        }
        return count;
    }, buffer.toString("base64"));
}

/**
 * Draws a closed rectangular lasso loop around [x1..x2, y1..y2] relative to the canvas.
 */
async function drawLassoBox(
    page: Page,
    box: { x: number; y: number },
    x1: number,
    y1: number,
    x2: number,
    y2: number,
): Promise<void> {
    const corners = [
        { x: x1, y: y1 },
        { x: x2, y: y1 },
        { x: x2, y: y2 },
        { x: x1, y: y2 },
        { x: x1, y: y1 },
    ];
    await page.mouse.move(box.x + corners[0].x, box.y + corners[0].y);
    await page.mouse.down({ button: "left" });
    for (let i = 1; i < corners.length; i++) {
        await page.mouse.move(box.x + corners[i].x, box.y + corners[i].y, {
            steps: 6,
        });
    }
    await page.mouse.up({ button: "left" });
    await page.waitForTimeout(120);
}

/**
 * Drags from (sx, sy) to (ex, ey) relative to the canvas.
 */
async function dragCanvas(
    page: Page,
    box: { x: number; y: number },
    sx: number,
    sy: number,
    ex: number,
    ey: number,
): Promise<void> {
    await page.mouse.move(box.x + sx, box.y + sy);
    await page.mouse.down({ button: "left" });
    await page.mouse.move(box.x + ex, box.y + ey, { steps: 10 });
    await page.mouse.up({ button: "left" });
    await page.waitForTimeout(150);
}

test.describe("Lasso Selection & Move Tool", () => {
    test("selects, allows repeated floating drags, preserves orientation, commits on tool switch, and undoes in 1 step", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const sizeSlider = page.locator('input[type="range"]').first();
        await sizeSlider.fill("14");
        await sizeSlider.blur();

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        // Draw an asymmetric horizontal stroke in the UPPER half of [440..560, 340..460]
        // (canvas center is y=400 on 1280x800, so upper half is y=365 and lower half is y=435)
        await dragCanvas(page, box, 470, 365, 530, 365);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(120);

        const origUpperClip = {
            x: box.x + 455,
            y: box.y + 345,
            width: 90,
            height: 40,
        };
        const origLowerClip = {
            x: box.x + 455,
            y: box.y + 415,
            width: 90,
            height: 40,
        };
        const movedUpperClip = {
            x: box.x + 675,
            y: box.y + 345,
            width: 90,
            height: 40,
        };
        const movedLowerClip = {
            x: box.x + 675,
            y: box.y + 415,
            width: 90,
            height: 40,
        };

        const initUpperInk = await countInkPixels(page, origUpperClip);
        const initLowerInk = await countInkPixels(page, origLowerClip);
        const mirroredY = initLowerInk > initUpperInk;
        const origActiveClip = mirroredY ? origLowerClip : origUpperClip;
        const movedActiveClip = mirroredY ? movedLowerClip : movedUpperClip;
        const movedEmptyClip = mirroredY ? movedUpperClip : movedLowerClip;

        expect(await countInkPixels(page, origActiveClip)).toBeGreaterThan(50);

        // Switch to Lasso via keyboard 'L'
        const activeToolButton = page.locator("button[data-active-tool]");
        const gradeButton = page.locator('button[title="pencil grade"]');
        const colorButton = page.locator('button[title="Color"]');
        await page.keyboard.press("l");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "lasso",
        );
        await expect(gradeButton).toBeDisabled();
        await expect(colorButton).toBeDisabled();
        await expect(sizeSlider).toBeDisabled();

        // 1. Draw lasso around [440..560, 340..460]
        await drawLassoBox(page, box, 440, 340, 560, 460);

        // 2. First drag (+120px right) and release -> remains floating/uncommitted
        await dragCanvas(page, box, 500, 400, 620, 400);

        // 3. Second drag (+100px more right, total +220px) -> confirms repeated adjustment
        await dragCanvas(page, box, 620, 400, 720, 400);

        // 4. Switch to Pencil ('B') to commit selection
        await page.keyboard.press("b");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "brush",
        );
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        // Original spot is empty; moved spot preserves exact same vertical half (no Y-flip)
        expect(await countInkPixels(page, origActiveClip)).toBe(0);
        expect(await countInkPixels(page, movedActiveClip)).toBeGreaterThan(50);
        expect(await countInkPixels(page, movedEmptyClip)).toBe(0);

        // 5. Single Undo reverts the committed move back to original position
        const undoButton = page.locator('button[title="Undo (Ctrl+Z)"]');
        await expect(undoButton).toBeEnabled();
        await undoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        expect(await countInkPixels(page, origActiveClip)).toBeGreaterThan(50);
        expect(await countInkPixels(page, movedActiveClip)).toBe(0);

        expect(pageErrors).toEqual([]);
    });

    test("cancels floating move via Escape and Undo, commits on outside tap, and allows empty selection", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const sizeSlider = page.locator('input[type="range"]').first();
        await sizeSlider.fill("14");
        await sizeSlider.blur();

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        // Draw a stroke along canvas vertical center y=400 (invariant under backend Y orientation)
        await dragCanvas(page, box, 480, 400, 540, 400);

        const origClip = {
            x: box.x + 465,
            y: box.y + 380,
            width: 90,
            height: 40,
        };
        const movedClip = {
            x: box.x + 645,
            y: box.y + 380,
            width: 90,
            height: 40,
        };

        // Select Lasso via unified Tools popover
        const activeToolButton = page.locator("button[data-active-tool]");
        await activeToolButton.click();
        await page
            .getByRole("menu", { name: "Tools" })
            .getByRole("menuitem", { name: /^Lasso/ })
            .click();
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "lasso",
        );

        // 1. Move then cancel with Escape -> restores original position
        await drawLassoBox(page, box, 450, 360, 570, 440);
        await dragCanvas(page, box, 510, 400, 690, 400);
        await page.keyboard.press("Escape");
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        expect(await countInkPixels(page, origClip)).toBeGreaterThan(50);
        expect(await countInkPixels(page, movedClip)).toBe(0);

        // 2. Move then cancel with Undo button while floating -> cancels move without undoing stroke
        await drawLassoBox(page, box, 450, 360, 570, 440);
        await dragCanvas(page, box, 510, 400, 690, 400);
        const undoButton = page.locator('button[title="Undo (Ctrl+Z)"]');
        await expect(undoButton).toBeEnabled();
        await undoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        expect(await countInkPixels(page, origClip)).toBeGreaterThan(50);
        expect(await countInkPixels(page, movedClip)).toBe(0);

        // 3. Move then tap outside polygon to commit
        await drawLassoBox(page, box, 450, 360, 570, 440);
        await dragCanvas(page, box, 510, 400, 690, 400);
        // Tap well outside the moved polygon [630..750, 360..440]
        await page.mouse.click(box.x + 500, box.y + 540);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        expect(await countInkPixels(page, origClip)).toBe(0);
        expect(await countInkPixels(page, movedClip)).toBeGreaterThan(50);

        // 4. Empty transparent area can be selected and dragged without error
        await drawLassoBox(page, box, 450, 500, 550, 580);
        await dragCanvas(page, box, 500, 540, 620, 540);
        await page.keyboard.press("b");
        await page.waitForTimeout(150);

        expect(pageErrors).toEqual([]);
    });

    test("switches to Lasso Fill via popover, fills with color and alpha, supports Undo/Redo, Escape cancel, and commits pending cut move", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        const activeToolButton = page.locator("button[data-active-tool]");
        const previousToolButton = page.locator("button[data-previous-tool]");
        const toolsMenu = page.getByRole("menu", { name: "Tools" });
        const gradeButton = page.locator('button[title="pencil grade"]');
        const colorButton = page.locator('button[title="Color"]');
        const sizeSlider = page.locator('input[type="range"]').first();
        const undoButton = page.locator('button[title="Undo (Ctrl+Z)"]');
        const redoButton = page.locator(
            'button[title="Redo (Ctrl+Y / Ctrl+Shift+Z)"]',
        );

        // Select Lasso Cut via Tools menu first, then expand Lasso Modes -> select Fill.
        await activeToolButton.click();
        await expect(toolsMenu).toBeVisible();
        await toolsMenu.getByRole("menuitem", { name: /^Lasso/ }).click();
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "lasso",
        );
        await expect(activeToolButton).toHaveAttribute(
            "data-lasso-mode",
            "cut",
        );
        await expect(colorButton).toBeDisabled();

        await activeToolButton.click();
        await toolsMenu.getByRole("button", { name: "Lasso Modes" }).click();
        const lassoModesGroup = toolsMenu.getByRole("group", {
            name: "Lasso Modes",
        });
        await expect(lassoModesGroup).toBeVisible();
        await lassoModesGroup.getByRole("menuitem", { name: "Fill" }).click();
        await expect(toolsMenu).toBeHidden();
        await expect(activeToolButton).toHaveAttribute(
            "data-lasso-mode",
            "fill",
        );
        // Previous tool now remembers Lasso Cut so user can 1-click swap Cut <-> Fill.
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-tool",
            "lasso",
        );
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-lasso-mode",
            "cut",
        );

        // AC-002: Color enabled in Fill mode, grade & size disabled; changing color/alpha keeps Fill active.
        await expect(colorButton).toBeEnabled();
        await expect(gradeButton).toBeDisabled();
        await expect(sizeSlider).toBeDisabled();

        await colorButton.click();
        const pickerDialog = page.getByRole("dialog", { name: "Color Picker" });
        await expect(pickerDialog).toBeVisible();
        const hexInput = pickerDialog.locator("input").first();
        await hexInput.click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("cc3322");
        await expect(colorButton).toHaveAttribute("data-color", "#cc3322");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "lasso",
        );
        await expect(activeToolButton).toHaveAttribute(
            "data-lasso-mode",
            "fill",
        );
        await page.keyboard.press("Escape");
        await expect(pickerDialog).toBeHidden();

        // AC-003: Draw a lasso fill polygon centered on y=400 -> inside fills, outside stays blank.
        const fillInsideClip = {
            x: box.x + 560,
            y: box.y + 380,
            width: 40,
            height: 40,
        };
        const fillOutsideClip = {
            x: box.x + 700,
            y: box.y + 380,
            width: 40,
            height: 40,
        };
        await drawLassoBox(page, box, 530, 350, 630, 450);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(150);

        expect(await countInkPixels(page, fillInsideClip)).toBeGreaterThan(
            1200,
        );
        expect(await countInkPixels(page, fillOutsideClip)).toBe(0);

        // AC-004: Single Undo removes fill completely; Redo restores it.
        await expect(undoButton).toBeEnabled();
        await undoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(150);
        expect(await countInkPixels(page, fillInsideClip)).toBe(0);

        await expect(redoButton).toBeEnabled();
        await redoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(150);
        expect(await countInkPixels(page, fillInsideClip)).toBeGreaterThan(
            1200,
        );

        // Undo back to clean canvas, then verify Escape cancels in-progress fill drag (AC-005).
        await undoButton.click();
        await page.waitForTimeout(150);
        await page.mouse.move(box.x + 530, box.y + 350);
        await page.mouse.down({ button: "left" });
        await page.mouse.move(box.x + 630, box.y + 350, { steps: 5 });
        await page.mouse.move(box.x + 630, box.y + 450, { steps: 5 });
        await page.keyboard.press("Escape");
        await page.mouse.up({ button: "left" });
        await page.mouse.move(10, 10);
        await page.waitForTimeout(150);
        expect(await countInkPixels(page, fillInsideClip)).toBe(0);

        // Tiny < 4px tap does not fill or push history.
        await page.mouse.click(box.x + 580, box.y + 400);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(100);
        expect(await countInkPixels(page, fillInsideClip)).toBe(0);

        // AC-007: Self-intersecting figure-8 & canvas-edge clipping fills without errors.
        const fig8 = [
            { x: 540, y: 360 },
            { x: 640, y: 440 },
            { x: 640, y: 360 },
            { x: 540, y: 440 },
            { x: 540, y: 360 },
        ];
        await page.mouse.move(box.x + fig8[0].x, box.y + fig8[0].y);
        await page.mouse.down({ button: "left" });
        for (let i = 1; i < fig8.length; i++) {
            await page.mouse.move(box.x + fig8[i].x, box.y + fig8[i].y, {
                steps: 6,
            });
        }
        await page.mouse.up({ button: "left" });
        await page.mouse.move(10, 10);
        await page.waitForTimeout(150);
        expect(await countInkPixels(page, fillInsideClip)).toBeGreaterThan(200);

        // AC-006: Swap back to Cut / Move via Previous Tool button, drag selection (uncommitted), then swap back to Fill -> commits move.
        await previousToolButton.click();
        await expect(activeToolButton).toHaveAttribute(
            "data-lasso-mode",
            "cut",
        );
        await expect(colorButton).toBeDisabled();

        await drawLassoBox(page, box, 520, 340, 660, 460);
        await dragCanvas(page, box, 590, 400, 720, 400);

        // Switching to Fill via Previous Tool button commits the pending cut move.
        await previousToolButton.click();
        await expect(activeToolButton).toHaveAttribute(
            "data-lasso-mode",
            "fill",
        );
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);
        expect(await countInkPixels(page, fillInsideClip)).toBe(0);
        expect(await countInkPixels(page, fillOutsideClip)).toBeGreaterThan(
            150,
        );

        expect(pageErrors).toEqual([]);
    });

    test("supports Lasso Copy mode preserving source pixels, Escape cancel, and 1-step Undo", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const sizeSlider = page.locator('input[type="range"]').first();
        await sizeSlider.fill("14");
        await sizeSlider.blur();

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        // Draw a stroke at canvas vertical center y=400.
        await dragCanvas(page, box, 470, 400, 530, 400);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(120);

        const origClip = {
            x: box.x + 460,
            y: box.y + 380,
            width: 80,
            height: 40,
        };
        const copyClip = {
            x: box.x + 640,
            y: box.y + 380,
            width: 80,
            height: 40,
        };
        expect(await countInkPixels(page, origClip)).toBeGreaterThan(50);

        // Select Lasso Copy via Tools -> Lasso Modes -> Copy.
        const activeToolButton = page.locator("button[data-active-tool]");
        const toolsMenu = page.getByRole("menu", { name: "Tools" });
        await activeToolButton.click();
        await toolsMenu.getByRole("button", { name: "Lasso Modes" }).click();
        await toolsMenu
            .getByRole("group", { name: "Lasso Modes" })
            .getByRole("menuitem", { name: "Copy" })
            .click();
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "lasso",
        );
        await expect(activeToolButton).toHaveAttribute(
            "data-lasso-mode",
            "copy",
        );

        // 1. Copy drag then Escape -> cancels copy without affecting original.
        await drawLassoBox(page, box, 440, 350, 560, 450);
        await dragCanvas(page, box, 500, 400, 680, 400);
        await page.keyboard.press("Escape");
        await page.mouse.move(10, 10);
        await page.waitForTimeout(150);

        expect(await countInkPixels(page, origClip)).toBeGreaterThan(50);
        expect(await countInkPixels(page, copyClip)).toBe(0);

        // 2. Copy drag then outside tap -> commits duplicate while keeping original.
        await drawLassoBox(page, box, 440, 350, 560, 450);
        await dragCanvas(page, box, 500, 400, 680, 400);
        await page.mouse.click(box.x + 500, box.y + 560);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        expect(await countInkPixels(page, origClip)).toBeGreaterThan(50);
        expect(await countInkPixels(page, copyClip)).toBeGreaterThan(50);

        // 3. Single Undo removes only the copied pixels and keeps original intact.
        const undoButton = page.locator('button[title="Undo (Ctrl+Z)"]');
        await undoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        expect(await countInkPixels(page, origClip)).toBeGreaterThan(50);
        expect(await countInkPixels(page, copyClip)).toBe(0);

        expect(pageErrors).toEqual([]);
    });

    test("scales via 8-point handles and flips horizontally and vertically when dragged across anchor edges", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const sizeSlider = page.locator('input[type="range"]').first();
        await sizeSlider.fill("14");
        await sizeSlider.blur();

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;
        const undoButton = page.locator('button[title="Undo (Ctrl+Z)"]');

        // Draw an asymmetric vertical stroke on the RIGHT side of [500..620, 340..460] (x=590).
        await dragCanvas(page, box, 590, 365, 590, 435);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(120);

        const origRightClip = {
            x: box.x + 570,
            y: box.y + 355,
            width: 40,
            height: 90,
        };
        const stretchedRightClip = {
            x: box.x + 655,
            y: box.y + 355,
            width: 65,
            height: 90,
        };
        expect(await countInkPixels(page, origRightClip)).toBeGreaterThan(50);
        expect(await countInkPixels(page, stretchedRightClip)).toBe(0);

        // Switch to Lasso Cut via 'L'.
        await page.keyboard.press("l");

        // 1. Scale wider via East edge handle (620, 400) -> (740, 400), commit, then Undo.
        await drawLassoBox(page, box, 500, 340, 620, 460);
        await dragCanvas(page, box, 620, 400, 740, 400);
        await page.mouse.click(box.x + 500, box.y + 560);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        expect(
            await countInkPixels(page, stretchedRightClip),
        ).toBeGreaterThan(50);

        await undoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);
        expect(await countInkPixels(page, stretchedRightClip)).toBe(0);
        expect(await countInkPixels(page, origRightClip)).toBeGreaterThan(50);

        // 2. Flip horizontally by dragging East handle (620, 400) across West anchor (500) to (380, 400).
        // Original bar was near right side of [500..620] (u≈0.75); flipped rect is [380..500] so bar lands near left side (x≈410).
        await drawLassoBox(page, box, 500, 340, 620, 460);
        await dragCanvas(page, box, 620, 400, 380, 400);
        await page.mouse.click(box.x + 500, box.y + 560);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        const flippedLeftClip = {
            x: box.x + 390,
            y: box.y + 355,
            width: 45,
            height: 90,
        };
        const flippedRightClip = {
            x: box.x + 455,
            y: box.y + 355,
            width: 40,
            height: 90,
        };
        expect(await countInkPixels(page, flippedLeftClip)).toBeGreaterThan(50);
        expect(await countInkPixels(page, flippedRightClip)).toBe(0);
        expect(await countInkPixels(page, origRightClip)).toBe(0);

        await undoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);
        expect(await countInkPixels(page, flippedLeftClip)).toBe(0);
        expect(await countInkPixels(page, origRightClip)).toBeGreaterThan(50);

        // 3. Flip vertically by dragging South handle across North anchor.
        await page.locator('button[title="Clear Canvas"]').click();
        await page.waitForTimeout(150);
        await page.keyboard.press("b");
        // Draw asymmetric horizontal bar near y=435 inside [500..620, 340..460].
        await dragCanvas(page, box, 530, 435, 590, 435);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(120);

        const origUpperClip = {
            x: box.x + 520,
            y: box.y + 345,
            width: 80,
            height: 40,
        };
        const origLowerClip = {
            x: box.x + 520,
            y: box.y + 415,
            width: 80,
            height: 40,
        };
        const initUpperInk = await countInkPixels(page, origUpperClip);
        const initLowerInk = await countInkPixels(page, origLowerClip);
        const mirroredY = initUpperInk > initLowerInk;
        const origVertClip = mirroredY ? origUpperClip : origLowerClip;
        expect(await countInkPixels(page, origVertClip)).toBeGreaterThan(50);

        await page.keyboard.press("l");
        await drawLassoBox(page, box, 500, 340, 620, 460);
        // Drag South handle (560, 460) up across North anchor (340) to (560, 220).
        // In doc space the bar at 435 (25px from 460) flips to 245 (25px from 220, outer half of [220..340]).
        await dragCanvas(page, box, 560, 460, 560, 220);
        await page.mouse.click(box.x + 500, box.y + 560);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        const flippedOuterClip = mirroredY
            ? { x: box.x + 520, y: box.y + 535, width: 80, height: 40 }
            : { x: box.x + 520, y: box.y + 225, width: 80, height: 40 };
        const flippedInnerClip = mirroredY
            ? { x: box.x + 520, y: box.y + 465, width: 80, height: 40 }
            : { x: box.x + 520, y: box.y + 295, width: 80, height: 40 };

        expect(await countInkPixels(page, flippedOuterClip)).toBeGreaterThan(
            50,
        );
        expect(await countInkPixels(page, flippedInnerClip)).toBe(0);
        expect(await countInkPixels(page, origVertClip)).toBe(0);

        await undoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);
        expect(await countInkPixels(page, flippedOuterClip)).toBe(0);
        expect(await countInkPixels(page, origVertClip)).toBeGreaterThan(50);

        expect(pageErrors).toEqual([]);
    });
});
