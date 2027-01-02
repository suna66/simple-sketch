import { expect, test, type Page } from "@playwright/test";
import { openSketchApp } from "../helpers/canvas";

/**
 * Sets brush hex color and optional alpha percentage (0-100) via SketchPicker.
 */
async function setColorAndAlpha(
    page: Page,
    hex6: string,
    alphaPercent?: number,
): Promise<void> {
    const colorButton = page.locator('button[title="Color"]');
    await colorButton.click();
    const pickerDialog = page.getByRole("dialog", { name: "Color Picker" });
    await expect(pickerDialog).toBeVisible();

    const hexInput = pickerDialog.locator("input").first();
    await hexInput.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(hex6);
    await expect(colorButton).toHaveAttribute(
        "data-color",
        `#${hex6.toLowerCase()}`,
    );

    if (alphaPercent !== undefined) {
        const alphaInput = pickerDialog.locator("input").last();
        await alphaInput.click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type(String(alphaPercent));
    }

    await page.keyboard.press("Escape");
    await expect(pickerDialog).toBeHidden();
}

/**
 * Switches Lasso mode via the Tools popover.
 */
async function selectLassoMode(
    page: Page,
    modeLabel: "Cut / Move" | "Copy" | "Fill",
): Promise<void> {
    await page.locator("button[data-active-tool]").click();
    const toolsMenu = page.getByRole("menu", { name: "Tools" });
    await expect(toolsMenu).toBeVisible();
    await toolsMenu.locator('button[aria-label="Lasso Modes"]').click();
    await toolsMenu
        .getByRole("menuitem", { name: modeLabel, exact: true })
        .click();
    await expect(toolsMenu).toBeHidden();
}

/**
 * Drags a closed rectangle around [x1..x2, y1..y2] relative to the canvas element.
 */
async function dragClosedRect(
    page: Page,
    box: { x: number; y: number },
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    stepsPerEdge = 6,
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
            steps: stepsPerEdge,
        });
    }
    await page.mouse.up({ button: "left" });
    await page.waitForTimeout(150);
}

/**
 * Counts pixels matching a red, blue, or green predicate inside a screenshot clip region.
 */
async function countColorPixels(
    page: Page,
    clip: { x: number; y: number; width: number; height: number },
    channel: "red" | "blue" | "green",
): Promise<number> {
    const buffer = await page.screenshot({ clip });
    return await page.evaluate(
        async ({ pngBase64, ch }) => {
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
            const data = ctx.getImageData(
                0,
                0,
                bitmap.width,
                bitmap.height,
            ).data;
            bitmap.close();

            let count = 0;
            for (let i = 0; i < data.length; i += 4) {
                const r = data[i];
                const g = data[i + 1];
                const b = data[i + 2];
                if (ch === "red" && r > 170 && r - g > 35 && r - b > 35) {
                    count++;
                } else if (
                    ch === "blue" &&
                    b > 170 &&
                    b - r > 35 &&
                    b - g > 20
                ) {
                    count++;
                } else if (
                    ch === "green" &&
                    g > 150 &&
                    g - r > 30 &&
                    g - b > 30
                ) {
                    count++;
                }
            }
            return count;
        },
        { pngBase64: buffer.toString("base64"), ch: channel },
    );
}

/**
 * Toggles visibility of a named layer inside the LayerPanel popover.
 */
async function toggleLayerVisibility(
    page: Page,
    layerName: string,
    action: "Hide Layer" | "Show Layer",
): Promise<void> {
    await page.locator('button[aria-label="Layers"]').click();
    const layerDialog = page.getByRole("dialog", { name: "Layers" });
    await expect(layerDialog).toBeVisible();
    const row = layerDialog.locator('li[role="option"]', {
        hasText: layerName,
    });
    await row.locator(`button[aria-label="${action}"]`).click();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
}

test.describe("Selection Mask Tool (Tap Auto-Select, 10px Edge Snap & Masked Painting)", () => {
    test("tap auto-selects gap-closed regions, clips brush/eraser strokes, supports one-click fill, combine modes, invert, and Undo/Redo", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const activeToolButton = page.locator("button[data-active-tool]");
        const selectionBar = page.locator('[data-selection-bar="true"]');
        const cursor = page.locator("[data-select-tool]");
        const gradeButton = page.locator('button[title="pencil grade"]');
        const colorButton = page.locator('button[title="Color"]');
        const sizeSlider = page.locator('input[type="range"]').first();
        const undoButton = page.locator('button[title="Undo (Ctrl+Z)"]');
        const redoButton = page.locator(
            'button[title="Redo (Ctrl+Y / Ctrl+Shift+Z)"]',
        );

        await expect(selectionBar).toBeHidden();

        // Reset view to 100% zoom so 1 screen px === 1 document px.
        await page.keyboard.press("0");
        await page.waitForTimeout(150);

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        // Verify Help modal lists M shortcut.
        await page.locator('button[aria-label="Keyboard Shortcuts"]').click();
        await expect(page.locator("dialog.modal[open]")).toContainText(
            "Selection mask (drag / tap)",
        );
        await page.keyboard.press("Escape");

        // Add Layer 2 for line-art boundaries and draw two enclosed boxes centered
        // vertically around canvas midpoint y=400 (invariant across WebGPU / WebGL2 display):
        // Left box [360..480, 340..460] with a 3px gap on right wall (y=399..401);
        // Right box [540..660, 340..460] completely closed.
        await page.locator('button[aria-label="Layers"]').click();
        const layerDialog = page.getByRole("dialog", { name: "Layers" });
        await layerDialog.locator('button[aria-label="Add Layer"]').click();
        await page.keyboard.press("Escape");

        await selectLassoMode(page, "Fill");
        await setColorAndAlpha(page, "111111", 100);

        for (let pass = 0; pass < 2; pass++) {
            // Left box walls with 3px gap on right wall (y=399..401 open)
            await dragClosedRect(page, box, 360, 340, 480, 348, 2);
            await dragClosedRect(page, box, 360, 452, 480, 460, 2);
            await dragClosedRect(page, box, 360, 340, 368, 460, 2);
            await dragClosedRect(page, box, 472, 340, 480, 398, 2);
            await dragClosedRect(page, box, 472, 402, 480, 460, 2);

            // Right box walls (closed)
            await dragClosedRect(page, box, 540, 340, 660, 348, 2);
            await dragClosedRect(page, box, 540, 452, 660, 460, 2);
            await dragClosedRect(page, box, 540, 340, 548, 460, 2);
            await dragClosedRect(page, box, 652, 340, 660, 460, 2);
        }

        // Switch to Layer 1 (underneath line art) as active painting layer.
        await page.locator('button[aria-label="Layers"]').click();
        await layerDialog.getByRole("option", { name: /Layer 1/ }).click();
        await page.keyboard.press("Escape");

        // Switch to Selection Mask tool via M shortcut and verify UI state.
        await page.keyboard.press("m");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "select",
        );
        await expect(cursor).toHaveAttribute("data-select-tool", "true");
        await expect(colorButton).toBeEnabled();
        await expect(gradeButton).toBeDisabled();
        await expect(sizeSlider).toBeDisabled();

        // Color change keeps select tool active.
        await setColorAndAlpha(page, "cc3322", 100);
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "select",
        );

        // Tap inside the left box (with 3px gap) to auto-select it.
        await page.mouse.click(box.x + 420, box.y + 400);
        await expect(selectionBar).toBeVisible();

        // Default combine mode is "add".
        await expect(
            selectionBar.locator('button[data-combine-mode="add"]'),
        ).toHaveAttribute("aria-pressed", "true");

        // Switch to Brush (B), increase size, and paint across the left box boundary into outside space.
        await page.keyboard.press("b");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "brush",
        );
        await expect(selectionBar).toBeVisible();

        await sizeSlider.fill("40");
        await page.waitForTimeout(80);

        // Paint straight from outside left (x=305) across left box (x=420) to outside right (x=515)
        await page.mouse.move(box.x + 305, box.y + 400);
        await page.mouse.down({ button: "left" });
        await page.mouse.move(box.x + 515, box.y + 400, { steps: 18 });
        await page.mouse.up({ button: "left" });
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        const insideLeftRed = await countColorPixels(
            page,
            { x: box.x + 380, y: box.y + 380, width: 80, height: 40 },
            "red",
        );
        const outsideLeftRed = await countColorPixels(
            page,
            { x: box.x + 305, y: box.y + 380, width: 45, height: 40 },
            "red",
        );
        const outsideBetweenRed = await countColorPixels(
            page,
            { x: box.x + 490, y: box.y + 380, width: 40, height: 40 },
            "red",
        );

        expect(insideLeftRed).toBeGreaterThan(250);
        expect(outsideLeftRed).toBe(0);
        expect(outsideBetweenRed).toBe(0);

        // Eraser also respects selection mask: erase inside left box
        await page.keyboard.press("e");
        await sizeSlider.fill("50");
        await page.waitForTimeout(80);
        await page.mouse.move(box.x + 380, box.y + 400);
        await page.mouse.down({ button: "left" });
        await page.mouse.move(box.x + 460, box.y + 400, { steps: 10 });
        await page.mouse.up({ button: "left" });
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        const afterEraseRed = await countColorPixels(
            page,
            { x: box.x + 380, y: box.y + 380, width: 80, height: 40 },
            "red",
        );
        expect(afterEraseRed).toBeLessThan(100);

        // Undo eraser (restores red) and Undo brush (clears red); selection mask stays active.
        await undoButton.click();
        await page.waitForTimeout(150);
        await undoButton.click();
        await page.waitForTimeout(150);
        await expect(selectionBar).toBeVisible();
        expect(
            await countColorPixels(
                page,
                { x: box.x + 380, y: box.y + 380, width: 80, height: 40 },
                "red",
            ),
        ).toBe(0);

        // Bucket fill respects the selection mask: outside click is ignored, inside click fills blue.
        await page.keyboard.press("g");
        await setColorAndAlpha(page, "2255dd", 100);
        await page.mouse.click(box.x + 510, box.y + 400);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(150);
        expect(
            await countColorPixels(
                page,
                { x: box.x + 490, y: box.y + 360, width: 40, height: 80 },
                "blue",
            ),
        ).toBe(0);

        await page.mouse.click(box.x + 420, box.y + 400);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        await expect(selectionBar).toBeVisible();
        await expect(
            selectionBar.getByRole("button", { name: "Fill Selection" }),
        ).toHaveCount(0);

        const insideLeftBlue = await countColorPixels(
            page,
            { x: box.x + 380, y: box.y + 360, width: 80, height: 80 },
            "blue",
        );
        const outsideBetweenBlue = await countColorPixels(
            page,
            { x: box.x + 490, y: box.y + 360, width: 40, height: 80 },
            "blue",
        );
        const insideRightBlueBeforeAdd = await countColorPixels(
            page,
            { x: box.x + 560, y: box.y + 360, width: 80, height: 80 },
            "blue",
        );

        expect(insideLeftBlue).toBeGreaterThan(4000);
        expect(outsideBetweenBlue).toBe(0);
        expect(insideRightBlueBeforeAdd).toBe(0);

        // Undo / Redo one-click fill cleanly
        await undoButton.click();
        await page.waitForTimeout(150);
        expect(
            await countColorPixels(
                page,
                { x: box.x + 380, y: box.y + 360, width: 80, height: 80 },
                "blue",
            ),
        ).toBe(0);

        await redoButton.click();
        await page.waitForTimeout(150);
        expect(
            await countColorPixels(
                page,
                { x: box.x + 380, y: box.y + 360, width: 80, height: 80 },
                "blue",
            ),
        ).toBeGreaterThan(4000);

        // Switch back to Selection Mask (M) and tap inside right box in default Add mode -> union of both boxes.
        await page.keyboard.press("m");
        await page.mouse.click(box.x + 600, box.y + 400);
        await page.waitForTimeout(150);

        // Lasso Fill respects the selection mask: sweeping over both boxes fills only inside the union.
        await selectLassoMode(page, "Fill");
        await setColorAndAlpha(page, "22aa44", 100);
        await dragClosedRect(page, box, 360, 340, 660, 460, 4);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        expect(
            await countColorPixels(
                page,
                { x: box.x + 380, y: box.y + 360, width: 80, height: 80 },
                "green",
            ),
        ).toBeGreaterThan(2000);
        expect(
            await countColorPixels(
                page,
                { x: box.x + 560, y: box.y + 360, width: 80, height: 80 },
                "green",
            ),
        ).toBeGreaterThan(2000);
        expect(
            await countColorPixels(
                page,
                { x: box.x + 490, y: box.y + 360, width: 40, height: 80 },
                "green",
            ),
        ).toBe(0);

        // Undo green fill before testing Subtract tap on clean enclosed right box
        await undoButton.click();
        await page.waitForTimeout(150);

        // Subtract mode: tap right box to remove it, then verify bucket fill skips right box and fills left box with red
        await page.keyboard.press("m");
        await selectionBar
            .locator('button[data-combine-mode="subtract"]')
            .click();
        await page.mouse.click(box.x + 600, box.y + 400);
        await page.waitForTimeout(150);

        await page.keyboard.press("g");
        await setColorAndAlpha(page, "cc3322", 100);
        await page.mouse.click(box.x + 600, box.y + 400);
        await page.waitForTimeout(150);
        await page.mouse.click(box.x + 420, box.y + 400);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        expect(
            await countColorPixels(
                page,
                { x: box.x + 380, y: box.y + 360, width: 80, height: 80 },
                "red",
            ),
        ).toBeGreaterThan(2000);
        expect(
            await countColorPixels(
                page,
                { x: box.x + 560, y: box.y + 360, width: 80, height: 80 },
                "red",
            ),
        ).toBe(0);

        // Invert selection -> outside becomes selected, bucket fill at between-boxes area turns it blue!
        await selectionBar
            .getByRole("button", { name: "Invert Selection" })
            .click();
        await page.waitForTimeout(150);
        await setColorAndAlpha(page, "2255dd", 100);
        await page.mouse.click(box.x + 510, box.y + 400);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        expect(
            await countColorPixels(
                page,
                { x: box.x + 490, y: box.y + 360, width: 40, height: 80 },
                "blue",
            ),
        ).toBeGreaterThan(2000);

        // Clear selection via Esc
        await page.keyboard.press("Escape");
        await expect(selectionBar).toBeHidden();

        // Previous tool swap (Q) toggles between brush and select
        await page.keyboard.press("b");
        await page.keyboard.press("m");
        await page.keyboard.press("q");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "brush",
        );
        await page.keyboard.press("q");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "select",
        );

        expect(pageErrors).toEqual([]);
    });

    test("automatically snaps freehand selection within 10px of a color boundary while preserving paths beyond 10px", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const selectionBar = page.locator('[data-selection-bar="true"]');

        // Reset view to 100% zoom so 1 screen px === 1 document px.
        await page.keyboard.press("0");
        await page.waitForTimeout(150);

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        // Draw a solid blue reference square centered at y=400: [420..560, 330..470] on Layer 2
        await page.locator('button[aria-label="Layers"]').click();
        const layerDialog = page.getByRole("dialog", { name: "Layers" });
        await layerDialog.locator('button[aria-label="Add Layer"]').click();
        await page.keyboard.press("Escape");

        await selectLassoMode(page, "Fill");
        await setColorAndAlpha(page, "2255dd", 100);
        await dragClosedRect(page, box, 420, 330, 560, 470, 4);
        await dragClosedRect(page, box, 420, 330, 560, 470, 4);

        // Paint onto Layer 1 underneath so we can inspect exact snapped fill bounds
        await page.locator('button[aria-label="Layers"]').click();
        await layerDialog.getByRole("option", { name: /Layer 1/ }).click();
        await page.keyboard.press("Escape");

        // Switch to Selection Mask tool via Tools popover
        await page.locator("button[data-active-tool]").click();
        const toolsMenu = page.getByRole("menu", { name: "Tools" });
        await toolsMenu
            .getByRole("menuitem", { name: "Selection Mask (M)" })
            .click();

        // 1. Drag 6px OUTSIDE the blue square ([414..566, 324..476]) — within 10px snapping radius.
        await dragClosedRect(page, box, 414, 324, 566, 476, 12);
        await expect(selectionBar).toBeVisible();

        await setColorAndAlpha(page, "cc3322", 100);
        await selectLassoMode(page, "Fill");
        await dragClosedRect(page, box, 380, 290, 600, 510, 4);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        // Hide Layer 2 (blue square) to inspect Layer 1's red fill cleanly.
        await toggleLayerVisibility(page, "Layer 2", "Hide Layer");

        // Inside the blue square footprint: filled red
        const insideSnapRed = await countColorPixels(
            page,
            { x: box.x + 440, y: box.y + 350, width: 100, height: 100 },
            "red",
        );
        // Strip 2px..6px outside the left edge (x=414..418): inside raw drag path,
        // but pulled onto x=420 by 10px edge snapping!
        const outsideNearStripRed = await countColorPixels(
            page,
            { x: box.x + 414, y: box.y + 350, width: 4, height: 100 },
            "red",
        );

        expect(insideSnapRed).toBeGreaterThan(7000);
        expect(outsideNearStripRed).toBeLessThan(80);

        // 2. Show Layer 2 again, switch to New Selection (replace), and drag 30px OUTSIDE ([390..590, 300..500]).
        await toggleLayerVisibility(page, "Layer 2", "Show Layer");

        await page.keyboard.press("m");
        await selectionBar
            .locator('button[data-combine-mode="replace"]')
            .click();
        await dragClosedRect(page, box, 390, 300, 590, 500, 12);
        await selectLassoMode(page, "Fill");
        await dragClosedRect(page, box, 380, 290, 600, 510, 4);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);

        await toggleLayerVisibility(page, "Layer 2", "Hide Layer");

        // Outer strip (x=395..410, 10..25px outside blue square) WAS filled red because drag was > 10px away
        const outsideFarStripRed = await countColorPixels(
            page,
            { x: box.x + 395, y: box.y + 350, width: 15, height: 100 },
            "red",
        );
        expect(outsideFarStripRed).toBeGreaterThan(900);

        // Clear via button
        await selectionBar
            .getByRole("button", { name: "Clear Selection" })
            .click();
        await expect(selectionBar).toBeHidden();

        // 3. Verify selection & fill work cleanly under view transforms (flipX + rotate)
        await page.keyboard.press("m");
        await page.keyboard.press("h");
        await page.keyboard.press("r");
        await page.waitForTimeout(120);
        await dragClosedRect(page, box, 460, 340, 560, 440, 6);
        await expect(selectionBar).toBeVisible();
        await selectLassoMode(page, "Fill");
        await dragClosedRect(page, box, 440, 320, 580, 460, 4);
        await page.waitForTimeout(150);
        await page.keyboard.press("Escape");
        await expect(selectionBar).toBeHidden();

        expect(pageErrors).toEqual([]);
    });
});
