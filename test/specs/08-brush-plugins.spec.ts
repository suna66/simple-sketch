import path from "node:path";
import { expect, test } from "@playwright/test";
import { drawStroke, openSketchApp } from "../helpers/canvas";

const sampleZipPath = path.resolve(
    process.cwd(),
    "../plugins/dist/sample-tattoo-dot.zip",
);
const builtinPencilZipPath = path.resolve(
    process.cwd(),
    "../sketch-app/public/plugins/builtin-pencil.zip",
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

        // Change Pencil size to 40px, then switch to Tattoo Dot (defaultSize: 4px) and verify
        // the size slider immediately reflects each brush plugin's independent size.
        const sizeSlider = page.locator('input[type="range"]').first();
        const sizeLabel = page.getByText(/^\d+px$/);
        await sizeSlider.fill("40");
        await sizeSlider.blur();
        await expect(sizeLabel).toHaveText("40px");

        // Open unified Tools popover -> expand Brush Plugins -> select Tattoo Dot.
        const activeToolButton = page.locator("button[data-active-tool]");
        const previousToolButton = page.locator("button[data-previous-tool]");
        const toolsMenu = page.getByRole("menu", { name: "Tools" });

        await activeToolButton.click();
        await expect(toolsMenu).toBeVisible();
        await toolsMenu.getByRole("button", { name: "Brush Plugins" }).click();
        const brushGroup = toolsMenu.getByRole("group", {
            name: "Brush Plugins",
        });
        await expect(brushGroup).toBeVisible();
        await brushGroup
            .getByRole("menuitem", { name: "Tattoo Dot" })
            .click();
        await expect(toolsMenu).toBeHidden();
        await expect(sizeLabel).toHaveText("4px");

        // Adjust Tattoo Dot to 22px, then swap back and forth with Pencil (40px) via Previous Tool button!
        await sizeSlider.fill("22");
        await sizeSlider.blur();
        await expect(sizeLabel).toHaveText("22px");
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-plugin",
            "000000",
        );

        await previousToolButton.click();
        await expect(sizeLabel).toHaveText("40px");
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-plugin",
            "sample-tattoo-dot",
        );

        await previousToolButton.click();
        await expect(sizeLabel).toHaveText("22px");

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

        // Active brush falls back to built-in Pencil; previous tool stays valid (Eraser); popover only shows Pencil.
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-tool",
            "eraser",
        );
        await activeToolButton.click();
        await toolsMenu.getByRole("button", { name: "Brush Plugins" }).click();
        await expect(
            brushGroup.getByRole("menuitem", { name: "Pencil" }),
        ).toBeVisible();
        await expect(
            brushGroup.getByRole("menuitem", { name: "Tattoo Dot" }),
        ).toHaveCount(0);

        expect(pageErrors).toEqual([]);
    });

    test("keeps working and recovers cleanly when OPFS is wiped mid-session and after reload", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const clearAllOpfs = async (): Promise<void> => {
            await page.evaluate(async () => {
                const root = await navigator.storage.getDirectory();
                const names: string[] = [];
                for await (const [name] of (
                    root as FileSystemDirectoryHandle & {
                        entries(): AsyncIterable<[string, FileSystemHandle]>;
                    }
                ).entries()) {
                    names.push(name);
                }
                for (const name of names) {
                    await root.removeEntry(name, { recursive: true });
                }
            });
        };

        // Import external plugin, draw a stroke, and wait for OPFS autosave.
        await page.locator('button[title="Projects"]').click();
        const modal = page.getByRole("dialog", { name: "Projects" });
        await modal.getByRole("tab", { name: "Plugins" }).click();
        const fileInput = modal.locator(
            'input[type="file"][aria-label="Import Plugin ZIP"]',
        );
        await fileInput.setInputFiles(sampleZipPath);
        await expect(modal.getByRole("status")).toContainText(
            'Imported plugin "sample-tattoo-dot"',
        );
        await modal.getByRole("button", { name: "Close" }).first().click();

        await drawStroke(page, { x: 420, y: 280 }, { x: 560, y: 380 });
        await page.locator('button[aria-label="Save"]').click();
        const toast = page.locator('[role="status"][aria-live="polite"]');
        await expect(toast).toContainText("Saved", { timeout: 10_000 });

        // Simulate mobile browser evicting all OPFS storage mid-session.
        await clearAllOpfs();

        // Selecting the external plugin (even though its OPFS stamp is now gone) and drawing must not crash.
        const activeToolButton = page.locator("button[data-active-tool]");
        const toolsMenu = page.getByRole("menu", { name: "Tools" });
        await activeToolButton.click();
        await toolsMenu.getByRole("button", { name: "Brush Plugins" }).click();
        await toolsMenu
            .getByRole("group", { name: "Brush Plugins" })
            .getByRole("menuitem", { name: "Tattoo Dot" })
            .click();

        await drawStroke(page, { x: 440, y: 340 }, { x: 600, y: 440 });
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeEnabled();
        // Manual save recreates OPFS directories and persists the project again without errors.
        await page.locator('button[aria-label="Save"]').click();
        await expect
            .poll(
                () =>
                    page.evaluate(async () => {
                        const root = await navigator.storage.getDirectory();
                        try {
                            await root.getDirectoryHandle("simple-sketch");
                            return true;
                        } catch {
                            return false;
                        }
                    }),
                { timeout: 10_000 },
            )
            .toBe(true);
        await expect(toast).toContainText("Saved", { timeout: 10_000 });

        // Wipe OPFS again and reload the page to verify clean cold-start fallback to built-ins.
        await clearAllOpfs();
        await page.reload();
        await expect(page.locator("canvas#screen")).toBeVisible();
        const zoomReadout = page.locator("span", { hasText: /^\d+%$/ }).first();
        await expect(zoomReadout).not.toHaveText("100%", { timeout: 15_000 });

        // Only built-in Pencil & Eraser remain; external plugin is cleanly gone.
        await page.locator('button[title="Projects"]').click();
        await expect(modal).toBeVisible();
        await modal.getByRole("tab", { name: "Plugins" }).click();
        await expect(modal.getByText("Pencil", { exact: true })).toBeVisible();
        await expect(modal.getByText("Eraser", { exact: true })).toBeVisible();
        await expect(modal.getByText("Tattoo Dot", { exact: true })).toHaveCount(
            0,
        );
        await modal.getByRole("button", { name: "Close" }).first().click();

        // Drawing and saving after OPFS eviction + reload continue to work cleanly.
        await drawStroke(page, { x: 460, y: 300 }, { x: 620, y: 420 });
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeEnabled();
        await page.locator('button[aria-label="Save"]').click();
        await expect(toast).toContainText("Saved", { timeout: 10_000 });

        expect(pageErrors).toEqual([]);
    });
});
