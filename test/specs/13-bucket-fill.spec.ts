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
 * Draws a closed rectangular lasso box around [x1..x2, y1..y2] relative to canvas.
 */
async function drawLassoRect(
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
            steps: 3,
        });
    }
    await page.mouse.up({ button: "left" });
    await page.waitForTimeout(80);
}

/**
 * Counts pixels matching a red or blue predicate inside a screenshot clip region.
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
                if (ch === "red" && r > 175 && r - g > 35 && r - b > 35) {
                    count++;
                } else if (
                    ch === "blue" &&
                    b > 175 &&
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

test.describe("Bucket Fill Tool (Shortcut G & 3px Gap Closing)", () => {
    test("closes 3px gaps, leaks through 12px gaps, references visible line-art layer, supports Undo/Redo, and has no UI button", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        // AC-001: No Bucket Fill button exists in the UI.
        await expect(
            page.locator(
                'button[title*="Bucket" i], button[aria-label*="Bucket" i]',
            ),
        ).toHaveCount(0);

        const cursor = page.locator("[data-fill-tool]");
        const pencilButton = page.locator('button[title="Pencil (B)"]');
        const eraserButton = page.locator('button[title="Eraser (E)"]');
        const lassoButton = page.locator("button[data-lasso-mode]");
        const gradeButton = page.locator('button[title="pencil grade"]');
        const colorButton = page.locator('button[title="Color"]');
        const sizeSlider = page.locator('input[type="range"]').first();
        const undoButton = page.locator('button[title="Undo (Ctrl+Z)"]');
        const redoButton = page.locator(
            'button[title="Redo (Ctrl+Y / Ctrl+Shift+Z)"]',
        );

        // Reset view to 100% zoom so 1 screen px === 1 document px for exact 3px gap testing.
        await page.keyboard.press("0");
        await page.waitForTimeout(150);

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        // Create Layer 2 for line art; draw black walls using Lasso Fill (twice for solid barrier).
        await page.locator('button[aria-label="Layers"]').click();
        const layerDialog = page.getByRole("dialog", { name: "Layers" });
        await layerDialog.locator('button[aria-label="Add Layer"]').click();
        await page.keyboard.press("Escape");

        await lassoButton.click();
        await lassoButton.click();
        await page
            .getByRole("menu", { name: "Lasso Modes" })
            .getByRole("menuitem", { name: "Fill" })
            .click();
        await setColorAndAlpha(page, "111111", 100);

        // Box A [460..580, 340..460] with an exact 3px gap on its right wall (y=399..401).
        const drawSolidWall = async (
            x1: number,
            y1: number,
            x2: number,
            y2: number,
        ): Promise<void> => {
            await drawLassoRect(page, box, x1, y1, x2, y2);
            await drawLassoRect(page, box, x1, y1, x2, y2);
        };

        await drawSolidWall(460, 340, 580, 350); // top
        await drawSolidWall(460, 450, 580, 460); // bottom
        await drawSolidWall(460, 340, 470, 460); // left
        await drawSolidWall(570, 340, 580, 398); // right upper
        await drawSolidWall(570, 402, 580, 460); // right lower -> 3px gap [399..401]

        // Switch active layer to Layer 1 (underneath Layer 2 line art) for AC-004 multi-layer fill.
        await page.locator('button[aria-label="Layers"]').click();
        await layerDialog
            .getByRole("option", { name: /Layer 1/ })
            .click();
        await page.keyboard.press("Escape");

        // AC-001: Press 'G' to activate Bucket Fill tool.
        await page.keyboard.press("g");
        await expect(cursor).toHaveAttribute("data-fill-tool", "true");
        await expect(pencilButton).toHaveAttribute("aria-pressed", "false");
        await expect(eraserButton).toHaveAttribute("aria-pressed", "false");
        await expect(lassoButton).toHaveAttribute("aria-pressed", "false");
        await expect(colorButton).toBeEnabled();
        await expect(gradeButton).toBeDisabled();
        await expect(sizeSlider).toBeDisabled();

        // Changing color keeps Bucket Fill tool active; typing 'g' inside hex input does not affect tool.
        await setColorAndAlpha(page, "cc2222", 100);
        await expect(cursor).toHaveAttribute("data-fill-tool", "true");

        // AC-002, AC-003, AC-004: Click inside Box A (520, 400) -> fills inside red without leaking through 3px gap.
        const boxAInsideClip = {
            x: box.x + 500,
            y: box.y + 380,
            width: 40,
            height: 40,
        };
        const boxAOutsideClip = {
            x: box.x + 610,
            y: box.y + 380,
            width: 40,
            height: 40,
        };

        await page.mouse.click(box.x + 520, box.y + 400);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(300);

        expect(
            await countColorPixels(page, boxAInsideClip, "red"),
        ).toBeGreaterThan(1000);
        expect(await countColorPixels(page, boxAOutsideClip, "red")).toBe(0);

        // AC-004: Single Undo reverts the entire fill cleanly; Redo re-applies it.
        await expect(undoButton).toBeEnabled();
        await undoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(250);
        expect(await countColorPixels(page, boxAInsideClip, "red")).toBe(0);

        await expect(redoButton).toBeEnabled();
        await redoButton.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(250);
        expect(
            await countColorPixels(page, boxAInsideClip, "red"),
        ).toBeGreaterThan(1000);

        // AC-003: Box B [660..760, 340..460] with a 12px gap on right wall -> leaks outside when filled blue.
        await lassoButton.click();
        await setColorAndAlpha(page, "111111", 100);
        await drawSolidWall(660, 340, 760, 350); // top
        await drawSolidWall(660, 450, 760, 460); // bottom
        await drawSolidWall(660, 340, 670, 460); // left
        await drawSolidWall(750, 340, 760, 394); // right upper
        await drawSolidWall(750, 406, 760, 460); // right lower -> 12px gap

        await page.keyboard.press("g");
        await setColorAndAlpha(page, "2244dd", 100);
        await page.mouse.click(box.x + 710, box.y + 400);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(350);

        const boxBOutsideClip = {
            x: box.x + 790,
            y: box.y + 380,
            width: 40,
            height: 40,
        };
        expect(
            await countColorPixels(page, boxBOutsideClip, "blue"),
        ).toBeGreaterThan(800);

        // AC-005: Alt+click in Bucket Fill mode prioritizes temporary eyedropper without filling.
        await page.keyboard.down("Alt");
        await page.mouse.click(box.x + 520, box.y + 400);
        await page.keyboard.up("Alt");
        await expect
            .poll(async () => {
                const hex = (await colorButton.getAttribute("data-color")) ?? "";
                const r = Number.parseInt(hex.slice(1, 3), 16);
                const b = Number.parseInt(hex.slice(5, 7), 16);
                return r > 170 && b < 130;
            })
            .toBe(true);
        await expect(cursor).toHaveAttribute("data-fill-tool", "true");

        // AC-006: Help modal lists 'G' Bucket fill shortcut.
        await page.locator('button[aria-label="Keyboard Shortcuts"]').click();
        const helpModal = page.locator("dialog.modal", {
            hasText: "Keyboard Shortcuts",
        });
        await expect(helpModal).toBeVisible();
        await expect(helpModal).toContainText("Bucket fill");

        expect(pageErrors).toEqual([]);
    });
});
