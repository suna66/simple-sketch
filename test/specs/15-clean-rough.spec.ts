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
 * Draws a straight line stroke on the canvas.
 */
async function drawLine(
    page: Page,
    box: { x: number; y: number },
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    steps = 12,
): Promise<void> {
    await page.mouse.move(box.x + x1, box.y + y1);
    await page.mouse.down({ button: "left" });
    await page.mouse.move(box.x + x2, box.y + y2, { steps });
    await page.mouse.up({ button: "left" });
    await page.waitForTimeout(80);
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
 * Counts red or blue pixels inside a screenshot clip region.
 */
async function countColorPixels(
    page: Page,
    clip: { x: number; y: number; width: number; height: number },
    channel: "red" | "blue",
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
                }
            }
            return count;
        },
        { pngBase64: buffer.toString("base64"), ch: channel },
    );
}

/**
 * Opens the Clean Rough modal from the LayerPanel header button.
 */
async function openCleanRoughModal(page: Page) {
    await page.locator('button[aria-label="Layers"]').click();
    const layerDialog = page.getByRole("dialog", { name: "Layers" });
    await expect(layerDialog).toBeVisible();
    await layerDialog.locator('button[aria-label="Clean Rough Lines"]').click();
    const modal = page.getByRole("dialog", { name: "Clean Rough" });
    await expect(modal).toBeVisible();
    return modal;
}

/**
 * Toggles visibility of a named layer inside LayerPanel.
 */
async function setLayerVisibility(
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

test.describe("Clean Rough Lines (Algorithm-based Stray Line Cleanup)", () => {
    test("handles empty layer safely, cleans faint construction lines and double strokes onto a new Clean 1 layer while dimming rough layer to 25%", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        // Reset view to 100% zoom so screen px === document px.
        await page.keyboard.press("0");
        await page.waitForTimeout(150);

        // 1. Blank layer shows empty notice and keeps Apply disabled
        const emptyModal = await openCleanRoughModal(page);
        await expect(
            emptyModal.locator('[data-clean-rough-empty="true"]'),
        ).toBeVisible();
        await expect(
            emptyModal.getByRole("button", { name: "Apply Clean Rough" }),
        ).toBeDisabled();
        await page.keyboard.press("Escape");
        await expect(emptyModal).toBeHidden();

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;
        const sizeSlider = page.locator('input[type="range"]').first();

        // 2. Draw a bold double main line centered around y=400 (x=420..680)
        //    plus a faint construction line (18% alpha) at y=340 and y=460 (symmetric for backend invariance)
        await sizeSlider.fill("10");
        await sizeSlider.blur();
        await setColorAndAlpha(page, "111111", 100);
        // Double parallel stray lines separated by 3px (twice each for solid dark core)
        for (let pass = 0; pass < 2; pass++) {
            await drawLine(page, box, 420, 398, 680, 398);
            await drawLine(page, box, 420, 402, 680, 402);
        }

        // Faint construction lines (16% opacity) well above and below main stroke
        await setColorAndAlpha(page, "111111", 16);
        await drawLine(page, box, 420, 340, 680, 340);
        await drawLine(page, box, 420, 460, 680, 460);

        // Set output brush color to red (#cc3322) so cleaned layer lines are clearly distinguishable
        await setColorAndAlpha(page, "cc3322", 100);

        const modal = await openCleanRoughModal(page);
        await expect(
            modal.locator('[data-clean-rough-preview="true"]'),
        ).toBeVisible();
        await expect(
            modal.locator('[data-clean-rough-loading="true"]'),
        ).toBeHidden();

        // Switch preset to Strong then back to Medium and verify Apply is enabled
        await modal.locator('button[data-preset="strong"]').click();
        await expect(
            modal.locator('[data-clean-rough-loading="true"]'),
        ).toBeHidden();
        await modal.locator('button[data-preset="medium"]').click();
        await expect(
            modal.locator('[data-clean-rough-loading="true"]'),
        ).toBeHidden();

        const applyBtn = modal.getByRole("button", {
            name: "Apply Clean Rough",
        });
        await expect(applyBtn).toBeEnabled();
        await applyBtn.click();
        await expect(modal).toBeHidden();
        await page.waitForTimeout(200);

        // 3. Verify "Clean 1" layer was created above Layer 1 and Layer 1 opacity dropped to 25%
        await page.locator('button[aria-label="Layers"]').click();
        const layerDialog = page.getByRole("dialog", { name: "Layers" });
        const cleanRow = layerDialog.locator('li[role="option"]', {
            hasText: "Clean 1",
        });
        const roughRow = layerDialog.locator('li[role="option"]', {
            hasText: "Layer 1",
        });
        await expect(cleanRow).toHaveAttribute("aria-selected", "true");
        await expect(roughRow).toContainText("25%");
        await page.keyboard.press("Escape");

        // Hide Layer 1 so we measure Clean 1 output exclusively
        await setLayerVisibility(page, "Layer 1", "Hide Layer");
        await page.mouse.move(10, 10);
        await page.waitForTimeout(120);

        const mainLineRed = await countColorPixels(
            page,
            { x: box.x + 440, y: box.y + 382, width: 220, height: 36 },
            "red",
        );
        const faintTopRed = await countColorPixels(
            page,
            { x: box.x + 440, y: box.y + 325, width: 220, height: 30 },
            "red",
        );
        const faintBottomRed = await countColorPixels(
            page,
            { x: box.x + 440, y: box.y + 445, width: 220, height: 30 },
            "red",
        );

        expect(mainLineRed).toBeGreaterThan(250);
        expect(faintTopRed).toBe(0);
        expect(faintBottomRed).toBe(0);

        expect(pageErrors).toEqual([]);
    });

    test("scopes cleanup strictly to active selection mask when present and preserves selection on Escape cancel", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        await page.keyboard.press("0");
        await page.waitForTimeout(150);

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;
        const sizeSlider = page.locator('input[type="range"]').first();
        await sizeSlider.fill("10");
        await sizeSlider.blur();
        await setColorAndAlpha(page, "111111", 100);

        // Draw two separate dark strokes: left [380..480, y=400] and right [600..700, y=400]
        for (let pass = 0; pass < 2; pass++) {
            await drawLine(page, box, 380, 400, 480, 400);
            await drawLine(page, box, 600, 400, 700, 400);
        }

        // Select ONLY the left stroke with the Selection Mask tool (M)
        await page.keyboard.press("m");
        await dragClosedRect(page, box, 350, 350, 510, 450);
        const selectionBar = page.locator('[data-selection-bar="true"]');
        await expect(selectionBar).toBeVisible();

        // Open Clean Rough modal, confirm "Selection Only" badge, cancel via Esc -> selection stays intact!
        const firstModal = await openCleanRoughModal(page);
        await expect(
            firstModal.locator('[data-selection-scoped="true"]'),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(firstModal).toBeHidden();
        await expect(selectionBar).toBeVisible();

        // Set output color to blue (#2255dd) and Apply Clean Rough
        await setColorAndAlpha(page, "2255dd", 100);
        const modal = await openCleanRoughModal(page);
        await expect(
            modal.locator('[data-clean-rough-loading="true"]'),
        ).toBeHidden();
        await modal.getByRole("button", { name: "Apply Clean Rough" }).click();
        await expect(modal).toBeHidden();
        await page.waitForTimeout(200);

        // Clear selection overlay and hide Layer 1 to inspect Clean 1 exclusively
        await page.keyboard.press("Escape");
        await expect(selectionBar).toBeHidden();
        await setLayerVisibility(page, "Layer 1", "Hide Layer");
        await page.mouse.move(10, 10);
        await page.waitForTimeout(120);

        const leftCleanBlue = await countColorPixels(
            page,
            { x: box.x + 385, y: box.y + 382, width: 90, height: 36 },
            "blue",
        );
        const rightCleanBlue = await countColorPixels(
            page,
            { x: box.x + 605, y: box.y + 382, width: 90, height: 36 },
            "blue",
        );

        expect(leftCleanBlue).toBeGreaterThan(100);
        expect(rightCleanBlue).toBe(0);

        expect(pageErrors).toEqual([]);
    });
});
