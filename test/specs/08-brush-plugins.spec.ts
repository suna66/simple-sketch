import path from "node:path";
import { expect, test } from "@playwright/test";
import { drawStroke, openSketchApp } from "../helpers/canvas";

const sampleZipPath = path.resolve(
    process.cwd(),
    "../sketch-app/plugins/dist/sample-tattoo-dot.zip",
);
const builtinPencilZipPath = path.resolve(
    process.cwd(),
    "../sketch-app/public/plugin/builtin-pencil.zip",
);

test.describe("Brush Plugins (Built-in, Import, Select, Delete Fallback)", () => {
    test("imports sample Tattoo Dot plugin, selects via popover, draws, and falls back on delete", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        // Open Projects modal and switch to Plugins tab.
        await page.locator('button[title="Projects"]').click();
        const modal = page.getByRole("dialog", { name: "Projects" });
        await expect(modal).toBeVisible();

        await modal.getByRole("tab", { name: "Plugins" }).click();

        // Built-in Pencil and Eraser should be listed without delete buttons.
        await expect(modal.getByText("Pencil", { exact: true })).toBeVisible();
        await expect(modal.getByText("Eraser", { exact: true })).toBeVisible();
        await expect(modal.getByText("Built-in")).toHaveCount(2);

        // Reject overwriting a built-in plugin ID.
        const fileInput = modal.locator('input[type="file"][aria-label="Import Plugin ZIP"]');
        await fileInput.setInputFiles(builtinPencilZipPath);
        await expect(modal.getByRole("status")).toContainText("Cannot overwrite built-in plugin ID");

        // Import sample Tattoo Dot plugin ZIP.
        await fileInput.setInputFiles(sampleZipPath);
        await expect(modal.getByRole("status")).toContainText('Imported plugin "sample-tattoo-dot"');
        await expect(modal.getByText("Tattoo Dot", { exact: true })).toBeVisible();

        await modal.getByRole("button", { name: "Close" }).first().click();
        await expect(modal).toBeHidden();

        // Click active Pencil button to open Brush Plugins popover and select Tattoo Dot.
        const pencilButton = page.locator('button[title="Pencil (B)"]');
        await pencilButton.click();
        const brushMenu = page.getByRole("menu", { name: "Brush Plugins" });
        await expect(brushMenu).toBeVisible();
        await brushMenu.getByRole("menuitem", { name: "Tattoo Dot" }).click();
        await expect(brushMenu).toBeHidden();

        // Draw a stroke using the imported plugin.
        await drawStroke(page, { x: 400, y: 300 }, { x: 520, y: 420 });

        // Reopen Plugins tab and delete Tattoo Dot via two-step confirmation.
        await page.locator('button[title="Projects"]').click();
        await modal.getByRole("tab", { name: "Plugins" }).click();
        const deleteBtn = modal.getByRole("button", { name: "Delete Tattoo Dot" });
        await deleteBtn.click();
        await modal.getByRole("button", { name: "Confirm delete Tattoo Dot" }).click();

        await expect(modal.getByText("Tattoo Dot", { exact: true })).toHaveCount(0);
        await modal.getByRole("button", { name: "Close" }).first().click();

        // Active brush falls back to built-in Pencil; popover only shows Pencil.
        await pencilButton.click();
        await expect(brushMenu.getByRole("menuitem", { name: "Pencil" })).toBeVisible();
        await expect(brushMenu.getByRole("menuitem", { name: "Tattoo Dot" })).toHaveCount(0);

        expect(pageErrors).toEqual([]);
    });
});
