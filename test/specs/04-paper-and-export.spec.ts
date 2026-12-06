import fs from "node:fs";
import { expect, test } from "@playwright/test";
import { drawStroke, openSketchApp } from "../helpers/canvas";

test.describe("Paper Background Selection and PNG/PSD Export", () => {
    test("switches paper background between Plain, Grid, and Ruled", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const paperButton = page.locator(
            'button[aria-label="Paper Background"]',
        );
        await expect(paperButton).toHaveAttribute(
            "title",
            "Paper Background: Plain",
        );

        // Select Grid.
        await paperButton.click();
        const menu = page.locator('div[role="menu"]');
        await expect(menu).toBeVisible();
        await menu.getByRole("menuitemradio", { name: "Grid" }).click();
        await expect(menu).toBeHidden();
        await expect(paperButton).toHaveAttribute(
            "title",
            "Paper Background: Grid",
        );

        // Select Ruled.
        await paperButton.click();
        await expect(
            menu.getByRole("menuitemradio", { name: "Grid" }),
        ).toHaveAttribute("aria-checked", "true");
        await menu.getByRole("menuitemradio", { name: "Ruled" }).click();
        await expect(paperButton).toHaveAttribute(
            "title",
            "Paper Background: Ruled",
        );

        // Pressing Escape closes the open dropdown.
        await paperButton.click();
        await expect(menu).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();

        expect(pageErrors).toEqual([]);
    });

    test("exports valid PNG and PSD files", async ({ page }) => {
        const pageErrors = await openSketchApp(page);

        // Draw a stroke before exporting so the sketch layer has content.
        await drawStroke(page, { x: 480, y: 320 }, { x: 700, y: 460 });
        await expect(page.locator('button[title="Undo (Ctrl+Z)"]')).toBeEnabled();

        const exportButton = page.locator('button[aria-label="Export"]');

        // Export PNG and verify filename + PNG signature (89 50 4E 47).
        await exportButton.click();
        const [pngDownload] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("menuitem", { name: "Export PNG" }).click(),
        ]);
        expect(pngDownload.suggestedFilename()).toMatch(
            /^sketch_\d{8}_\d{6}\.png$/,
        );
        const pngPath = await pngDownload.path();
        expect(pngPath).toBeTruthy();
        const pngHeader = fs.readFileSync(pngPath!).subarray(0, 4);
        expect(Array.from(pngHeader)).toEqual([0x89, 0x50, 0x4e, 0x47]);

        // Export PSD and verify filename + PSD signature ("8BPS").
        await exportButton.click();
        const [psdDownload] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("menuitem", { name: "Export PSD" }).click(),
        ]);
        expect(psdDownload.suggestedFilename()).toMatch(
            /^sketch_\d{8}_\d{6}\.psd$/,
        );
        const psdPath = await psdDownload.path();
        expect(psdPath).toBeTruthy();
        const psdHeader = fs
            .readFileSync(psdPath!)
            .subarray(0, 4)
            .toString("ascii");
        expect(psdHeader).toBe("8BPS");

        expect(pageErrors).toEqual([]);
    });
});
