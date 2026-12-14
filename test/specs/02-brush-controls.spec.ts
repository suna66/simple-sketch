import { expect, test } from "@playwright/test";
import { openSketchApp } from "../helpers/canvas";

test.describe("Brush Controls (Tool, Grade, Color, Size, Panel Dock)", () => {
    test("switches between Pencil and Eraser via button and keyboard", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const pencilButton = page.locator('button[title="Pencil (B)"]');
        const eraserButton = page.locator('button[title="Eraser (E)"]');
        const gradeButton = page.locator('button[title="pencil grade"]');
        const colorInput = page.locator('input[type="color"][title="Color"]');

        // Default active tool is Pencil with grade & color enabled.
        await expect(pencilButton).toHaveAttribute("aria-pressed", "true");
        await expect(eraserButton).toHaveAttribute("aria-pressed", "false");
        await expect(gradeButton).toBeEnabled();
        await expect(colorInput).toBeEnabled();

        // Click Eraser button switches to Eraser and disables grade & color inputs.
        await eraserButton.click();
        await expect(eraserButton).toHaveAttribute("aria-pressed", "true");
        await expect(pencilButton).toHaveAttribute("aria-pressed", "false");
        await expect(gradeButton).toBeDisabled();
        await expect(colorInput).toBeDisabled();

        // Clicking active Eraser button again opens the Eraser Plugins popover.
        await eraserButton.click();
        await expect(page.getByRole("menu", { name: "Eraser Plugins" })).toBeVisible();

        // Pressing 'B' switches back to Pencil; pressing 'E' switches to Eraser.
        await page.keyboard.press("b");
        await expect(pencilButton).toHaveAttribute("aria-pressed", "true");
        await expect(gradeButton).toBeEnabled();

        await page.keyboard.press("e");
        await expect(eraserButton).toHaveAttribute("aria-pressed", "true");

        expect(pageErrors).toEqual([]);
    });

    test("cycles through all 6 pencil hardness grades", async ({ page }) => {
        const pageErrors = await openSketchApp(page);
        const gradeButton = page.locator('button[title="pencil grade"]');

        const expectedOrder = ["HB", "B", "2B", "4B", "H", "2H", "HB"];
        for (let i = 0; i < expectedOrder.length; i++) {
            await expect(gradeButton).toHaveText(expectedOrder[i]);
            if (i < expectedOrder.length - 1) {
                await gradeButton.click();
            }
        }

        expect(pageErrors).toEqual([]);
    });

    test("updates brush size via slider and bracket shortcuts, preserving per-tool size", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const sizeSlider = page.locator('input[type="range"]').first();
        const sizeLabel = page.getByText(/^\d+px$/);

        // Default pencil size is 4px.
        await expect(sizeLabel).toHaveText("4px");

        // Increase with ']' (+2px) and decrease with '[' (-2px).
        await page.keyboard.press("]");
        await expect(sizeLabel).toHaveText("6px");

        await page.keyboard.press("[");
        await expect(sizeLabel).toHaveText("4px");

        // Adjust via vertical range slider, then blur so global keyboard shortcuts are active.
        await sizeSlider.fill("28");
        await sizeSlider.blur();
        await expect(sizeLabel).toHaveText("28px");

        // Switching to Eraser reveals Eraser's independent default size (24px).
        await page.keyboard.press("e");
        await expect(sizeLabel).toHaveText("24px");

        // Switching back to Pencil preserves 28px.
        await page.keyboard.press("b");
        await expect(sizeLabel).toHaveText("28px");

        expect(pageErrors).toEqual([]);
    });

    test("changes brush color and toggles BrushCtrl left/right docking", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const colorInput = page.locator('input[type="color"][title="Color"]');
        await colorInput.fill("#cc3322");
        await expect(colorInput).toHaveValue("#cc3322");

        // BrushCtrl panel starts docked on the left (left-5) and toggles to right-5.
        const brushPanel = page.locator("div.fixed.top-1\\/2");
        await expect(brushPanel).toHaveClass(/\bleft-5\b/);

        const dockButton = brushPanel.locator("button").first();
        await dockButton.click();
        await expect(brushPanel).toHaveClass(/\bright-5\b/);

        await dockButton.click();
        await expect(brushPanel).toHaveClass(/\bleft-5\b/);

        expect(pageErrors).toEqual([]);
    });
});
