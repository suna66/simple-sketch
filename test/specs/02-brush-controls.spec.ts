import { expect, test } from "@playwright/test";
import { openSketchApp } from "../helpers/canvas";

test.describe("Brush Controls (Tool, Grade, Color, Size, Panel Dock)", () => {
    test("switches between tools via unified popover, previous-tool swap button, and keyboard", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const activeToolButton = page.locator("button[data-active-tool]");
        const previousToolButton = page.locator("button[data-previous-tool]");
        const gradeButton = page.locator('button[title="pencil grade"]');
        const colorInput = page.locator('button[title="Color"]');

        // Default active tool is Brush (Pencil) and initial previous tool is Eraser.
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "brush",
        );
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-tool",
            "eraser",
        );
        await expect(gradeButton).toBeEnabled();
        await expect(colorInput).toBeEnabled();

        // Click active tool button to open the compact icon-based 5-tool popover.
        await activeToolButton.click();
        const toolsMenu = page.getByRole("menu", { name: "Tools" });
        await expect(toolsMenu).toBeVisible();
        const brushItem = toolsMenu.getByRole("menuitem", { name: /^Brush/ });
        const eraserItem = toolsMenu.getByRole("menuitem", { name: /^Eraser/ });
        const lassoItem = toolsMenu.getByRole("menuitem", { name: /^Lasso/ });
        const eyedropperItem = toolsMenu.getByRole("menuitem", {
            name: /^Eyedropper/,
        });
        const fillItem = toolsMenu.getByRole("menuitem", {
            name: /^Bucket Fill/,
        });
        for (const item of [
            brushItem,
            eraserItem,
            lassoItem,
            eyedropperItem,
            fillItem,
        ]) {
            await expect(item).toBeVisible();
            await expect(item).toHaveText("");
        }

        // Expand Lasso Modes -> 3 icon-only buttons (Cut / Move, Copy, Fill); select Copy.
        await toolsMenu.getByRole("button", { name: "Lasso Modes" }).click();
        const lassoModesGroup = toolsMenu.getByRole("group", {
            name: "Lasso Modes",
        });
        await expect(lassoModesGroup).toBeVisible();
        const cutItem = lassoModesGroup.getByRole("menuitem", {
            name: "Cut / Move",
        });
        const copyItem = lassoModesGroup.getByRole("menuitem", {
            name: "Copy",
        });
        const lassoFillItem = lassoModesGroup.getByRole("menuitem", {
            name: "Fill",
        });
        for (const item of [cutItem, copyItem, lassoFillItem]) {
            await expect(item).toBeVisible();
            await expect(item).toHaveText("");
        }
        await copyItem.click();
        await expect(toolsMenu).toBeHidden();
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "lasso",
        );
        await expect(activeToolButton).toHaveAttribute(
            "data-lasso-mode",
            "copy",
        );
        // Switch back to Brush and verify Q returns to Lasso Copy.
        await page.keyboard.press("b");
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-tool",
            "lasso",
        );
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-lasso-mode",
            "copy",
        );
        await page.keyboard.press("q");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "lasso",
        );
        await expect(activeToolButton).toHaveAttribute(
            "data-lasso-mode",
            "copy",
        );
        // Return to Brush before testing Eraser selection.
        await page.keyboard.press("b");

        await activeToolButton.click();
        await expect(toolsMenu).toBeVisible();
        await toolsMenu.getByRole("menuitem", { name: /^Eraser/ }).click();
        await expect(toolsMenu).toBeHidden();
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "eraser",
        );
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-tool",
            "brush",
        );
        await expect(gradeButton).toBeDisabled();
        await expect(colorInput).toBeDisabled();

        // Expand Brush Plugins and Eraser Plugins sub-lists -> plugin names are shown as text.
        await activeToolButton.click();
        await toolsMenu.getByRole("button", { name: "Brush Plugins" }).click();
        const brushPluginsGroup = toolsMenu.getByRole("group", {
            name: "Brush Plugins",
        });
        await expect(brushPluginsGroup).toBeVisible();
        await expect(
            brushPluginsGroup.getByRole("menuitem", { name: "Pencil" }),
        ).toContainText("Pencil");
        await toolsMenu.getByRole("button", { name: "Eraser Plugins" }).click();
        await expect(
            toolsMenu.getByRole("group", { name: "Eraser Plugins" }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(toolsMenu).toBeHidden();

        // Clicking Previous Tool button swaps Eraser <-> Brush in one click.
        await previousToolButton.click();
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "brush",
        );
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-tool",
            "eraser",
        );
        await expect(gradeButton).toBeEnabled();

        await previousToolButton.click();
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "eraser",
        );
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-tool",
            "brush",
        );

        // Pressing 'Q' swaps current <-> previous tool, while Ctrl+Q does not.
        await page.keyboard.press("q");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "brush",
        );
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-tool",
            "eraser",
        );

        await page.keyboard.press("Control+q");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "brush",
        );

        await page.keyboard.press("q");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "eraser",
        );
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-tool",
            "brush",
        );

        // Pressing 'B' switches back to Pencil; pressing 'E' switches to Eraser.
        await page.keyboard.press("b");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "brush",
        );
        await expect(gradeButton).toBeEnabled();

        await page.keyboard.press("e");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "eraser",
        );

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

        const colorButton = page.locator('button[title="Color"]');
        await colorButton.click();
        const pickerDialog = page.getByRole("dialog", { name: "Color Picker" });
        await expect(pickerDialog).toBeVisible();

        const hexInput = pickerDialog.locator("input").first();
        await hexInput.click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("cc3322");
        await expect(colorButton).toHaveAttribute("data-color", "#cc3322");
        await expect(colorButton).toHaveAttribute("data-alpha", "1.00");

        // Alpha input (last input in SketchPicker: A 0-100) updates brush opacity.
        const alphaInput = pickerDialog.locator("input").last();
        await alphaInput.click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("45");
        await expect(colorButton).toHaveAttribute("data-alpha", "0.45");

        // Invalid hex input does not overwrite the active color.
        await hexInput.click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("zz");
        await expect(colorButton).toHaveAttribute("data-color", "#cc3322");

        // Typing shortcut keys inside hex input does not trigger global tool switches.
        await hexInput.press("e");
        await expect(
            page.locator("button[data-active-tool]"),
        ).toHaveAttribute("data-active-tool", "brush");

        // Pressing Escape closes the color picker popover.
        await page.keyboard.press("Escape");
        await expect(pickerDialog).toBeHidden();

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
