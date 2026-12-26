import fs from "node:fs";
import { expect, test } from "@playwright/test";
import { drawStroke, openSketchApp } from "../helpers/canvas";

test.describe("Multi-Layer Popup, Reorder, Opacity, Visibility, and Persistence", () => {
    test("opens layer popup from top-right round button and manages layers", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const layersButton = page.locator('button[aria-label="Layers"]');
        const layerPopup = page.locator('div[role="dialog"][aria-label="Layers"]');

        // Popup is closed initially and opens when clicking the top-right round button.
        await expect(layersButton).toBeVisible();
        await expect(layersButton).toHaveClass(/rounded-full/);
        await expect(layerPopup).toBeHidden();

        await layersButton.click();
        await expect(layerPopup).toBeVisible();

        const layerRows = layerPopup.locator('ul[role="listbox"] > li');
        await expect(layerRows).toHaveCount(1);
        await expect(layerRows.first()).toContainText("Layer 1");
        await expect(layerRows.first()).toHaveAttribute("aria-selected", "true");

        // Deleting the last remaining layer is disabled.
        await expect(
            layerRows.first().locator('button[aria-label="Delete Layer"]'),
        ).toBeDisabled();

        // Add Layer 2 -> inserted above Layer 1 (top of reverse-ordered list) and selected.
        await layerPopup.locator('button[aria-label="Add Layer"]').click();
        await expect(layerRows).toHaveCount(2);
        await expect(layerRows.nth(0)).toContainText("Layer 2");
        await expect(layerRows.nth(0)).toHaveAttribute("aria-selected", "true");
        await expect(layerRows.nth(1)).toContainText("Layer 1");

        // Adjust active layer (Layer 2) opacity to 50%.
        const opacitySlider = layerPopup.locator(
            'input[type="range"][aria-label="Layer Opacity"]',
        );
        await opacitySlider.fill("50");
        await opacitySlider.blur();
        await expect(layerRows.nth(0)).toContainText("50%");

        // Move Layer 2 down (so Layer 1 becomes top-most, Layer 2 becomes bottom).
        await layerRows
            .nth(0)
            .locator('button[aria-label="Move Layer Down"]')
            .click();
        await expect(layerRows.nth(0)).toContainText("Layer 1");
        await expect(layerRows.nth(1)).toContainText("Layer 2");

        // Toggle visibility on Layer 2.
        await layerRows
            .nth(1)
            .locator('button[aria-label="Hide Layer"]')
            .click();
        await expect(
            layerRows.nth(1).locator('button[aria-label="Show Layer"]'),
        ).toBeVisible();

        // Re-show Layer 2 and move it back up.
        await layerRows
            .nth(1)
            .locator('button[aria-label="Show Layer"]')
            .click();
        await layerRows
            .nth(1)
            .locator('button[aria-label="Move Layer Up"]')
            .click();
        await expect(layerRows.nth(0)).toContainText("Layer 2");

        // Close popup with Escape, draw a stroke on Layer 2, and save manually.
        await page.keyboard.press("Escape");
        await expect(layerPopup).toBeHidden();

        await drawStroke(page, { x: 460, y: 300 }, { x: 700, y: 420 });
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeEnabled();

        await page.locator('button[aria-label="Save"]').click();
        const toast = page.locator('[role="status"]');
        await expect(toast).toContainText("Saved", { timeout: 10_000 });

        await page.reload();
        await expect(page.locator("canvas#screen")).toBeVisible();
        await expect(
            page.locator("span", { hasText: /^\d+%$/ }).first(),
        ).not.toHaveText("100%", { timeout: 15_000 });
        await layersButton.click();
        await expect(layerRows).toHaveCount(2, { timeout: 15_000 });
        await expect(layerRows.nth(0)).toContainText("Layer 2");
        await expect(layerRows.nth(0)).toContainText("50%");
        await expect(layerRows.nth(0)).toHaveAttribute("aria-selected", "true");

        // Export PNG and PSD with multiple layers.
        const exportButton = page.locator('button[aria-label="Export"]');
        await exportButton.click();
        const [pngDownload] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("menuitem", { name: "Export PNG" }).click(),
        ]);
        const pngHeader = fs
            .readFileSync((await pngDownload.path())!)
            .subarray(0, 4);
        expect(Array.from(pngHeader)).toEqual([0x89, 0x50, 0x4e, 0x47]);

        await exportButton.click();
        const [psdDownload] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("menuitem", { name: "Export PSD" }).click(),
        ]);
        const psdHeader = fs
            .readFileSync((await psdDownload.path())!)
            .subarray(0, 4)
            .toString("ascii");
        expect(psdHeader).toBe("8BPS");

        // Delete Layer 2 and verify Layer 1 remains.
        await layersButton.click();
        await layerRows
            .nth(0)
            .locator('button[aria-label="Delete Layer"]')
            .click();
        await expect(layerRows).toHaveCount(1);
        await expect(layerRows.first()).toContainText("Layer 1");

        // Add Layer 2 again, draw, then Clear Canvas resets to a single blank Layer 1.
        await layerPopup.locator('button[aria-label="Add Layer"]').click();
        await expect(layerRows).toHaveCount(2);
        await page.keyboard.press("Escape");
        await drawStroke(page, { x: 460, y: 300 }, { x: 640, y: 400 });
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeEnabled();

        await page.locator('button[title="Clear Canvas"]').click();
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeDisabled();
        await layersButton.click();
        await expect(layerRows).toHaveCount(1);
        await expect(layerRows.first()).toContainText("Layer 1");
        await expect(layerRows.first()).toContainText("100%");
        await expect(layerRows.first()).toHaveAttribute("aria-selected", "true");

        expect(pageErrors).toEqual([]);
    });
});
