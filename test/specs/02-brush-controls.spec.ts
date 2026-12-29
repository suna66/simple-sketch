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

        // Cursor circle scales with canvas zoom (e.g. Eraser 100px at fit-zoom vs 100% zoom).
        await page.keyboard.press("e");
        await sizeSlider.fill("100");
        await sizeSlider.blur();
        const cursorCircle = page.locator('[data-cursor-circle="true"]');
        const fitWidth = (await cursorCircle.boundingBox())!.width;
        expect(fitWidth).toBeGreaterThan(35);
        expect(fitWidth).toBeLessThan(65);

        await page.keyboard.press("0");
        await page.waitForTimeout(100);
        const fullWidth = (await cursorCircle.boundingBox())!.width;
        expect(fullWidth).toBeGreaterThan(95);
        expect(fullWidth).toBeLessThan(105);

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

    test("manages 20-slot favorite colors (RGB + alpha), duplicate highlight, full limit, delete, reset, reload persistence, and corrupted storage fallback", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const colorButton = page.locator('button[title="Color"]');
        await colorButton.click();
        const pickerDialog = page.getByRole("dialog", { name: "Color Picker" });
        await expect(pickerDialog).toBeVisible();

        const favoritesGroup = pickerDialog.getByRole("group", {
            name: "Favorite Colors",
        });
        await expect(favoritesGroup).toBeVisible();
        await expect(
            favoritesGroup.locator("button[data-favorite-slot]"),
        ).toHaveCount(20);
        await expect(pickerDialog).toContainText("Favorites (14/20)");

        const addButton = pickerDialog.getByRole("button", {
            name: "Add current color to favorites",
        });
        const deleteToggle = pickerDialog.getByRole("button", {
            name: "Delete favorite colors",
        });
        const resetButton = pickerDialog.getByRole("button", {
            name: "Reset favorite colors",
        });

        // Set a custom semi-transparent color (#12ab34, alpha 0.45) and register via '+'
        const hexInput = pickerDialog.locator("input").first();
        await hexInput.click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("12ab34");
        const alphaInput = pickerDialog.locator("input").last();
        await alphaInput.click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("45");
        await expect(colorButton).toHaveAttribute("data-color", "#12ab34");
        await expect(colorButton).toHaveAttribute("data-alpha", "0.45");

        await addButton.click();
        await expect(pickerDialog).toContainText("Favorites (15/20)");
        const slot14 = favoritesGroup.locator('button[data-favorite-slot="14"]');
        await expect(slot14).toHaveAttribute("data-favorite-hex", "#12ab34");
        await expect(slot14).toHaveAttribute("data-favorite-alpha", "0.45");

        // Pressing '+' again with identical color highlights existing slot without duplicating
        await addButton.click();
        await expect(pickerDialog).toContainText("Favorites (15/20)");
        await expect(slot14).toHaveAttribute("data-highlighted", "true");

        // Switch to another opaque color, then click slot 14 -> restores both hex and alpha
        await favoritesGroup.locator('button[data-favorite-slot="9"]').click();
        await expect(colorButton).toHaveAttribute("data-color", "#cc3322");
        await expect(colorButton).toHaveAttribute("data-alpha", "1.00");

        await slot14.click();
        await expect(colorButton).toHaveAttribute("data-color", "#12ab34");
        await expect(colorButton).toHaveAttribute("data-alpha", "0.45");

        // Fill remaining 5 empty slots directly -> 20/20 disables '+'
        for (let idx = 15; idx < 20; idx++) {
            await favoritesGroup
                .locator(`button[data-favorite-slot="${idx}"]`)
                .click();
        }
        await expect(pickerDialog).toContainText("Favorites (20/20)");
        await expect(addButton).toBeDisabled();

        // Delete slot 0 via delete mode -> active color unchanged, count drops to 19/20, '+' re-enables
        await deleteToggle.click();
        await expect(deleteToggle).toHaveAttribute("aria-pressed", "true");
        const slot0 = favoritesGroup.locator('button[data-favorite-slot="0"]');
        await slot0.click();
        await expect(slot0).toHaveAttribute("data-favorite-hex", "");
        await expect(colorButton).toHaveAttribute("data-color", "#12ab34");
        await expect(colorButton).toHaveAttribute("data-alpha", "0.45");
        await expect(pickerDialog).toContainText("Favorites (19/20)");
        await expect(addButton).toBeEnabled();

        // Reload page -> localStorage restores deleted slot 0 and custom semi-transparent slot 14
        await page.reload();
        await page.locator("canvas#screen").waitFor({ state: "visible" });
        await page.waitForTimeout(300);

        await colorButton.click();
        await expect(pickerDialog).toBeVisible();
        await expect(pickerDialog).toContainText("Favorites (19/20)");
        await expect(
            favoritesGroup.locator('button[data-favorite-slot="0"]'),
        ).toHaveAttribute("data-favorite-hex", "");
        await expect(
            favoritesGroup.locator('button[data-favorite-slot="14"]'),
        ).toHaveAttribute("data-favorite-hex", "#12ab34");
        await expect(
            favoritesGroup.locator('button[data-favorite-slot="14"]'),
        ).toHaveAttribute("data-favorite-alpha", "0.45");

        // Reset restores default 14 presets + 6 empty slots
        await resetButton.click();
        await expect(pickerDialog).toContainText("Favorites (14/20)");
        await expect(
            favoritesGroup.locator('button[data-favorite-slot="0"]'),
        ).toHaveAttribute("data-favorite-hex", "#222226");
        await expect(
            favoritesGroup.locator('button[data-favorite-slot="14"]'),
        ).toHaveAttribute("data-favorite-hex", "");

        // Corrupted localStorage falls back cleanly to default 14/20 without page errors
        await page.evaluate(() => {
            window.localStorage.setItem(
                "simple-sketch:favorite-colors:v1",
                "{corrupted-json",
            );
        });
        await page.reload();
        await page.locator("canvas#screen").waitFor({ state: "visible" });
        await page.waitForTimeout(300);

        await colorButton.click();
        await expect(pickerDialog).toContainText("Favorites (14/20)");

        expect(pageErrors).toEqual([]);
    });
});
