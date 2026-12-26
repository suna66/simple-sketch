import { expect, test } from "@playwright/test";
import { openSketchApp } from "../helpers/canvas";

test.describe("Help Modal and Responsive Toolbar Layout", () => {
    test("opens and closes the keyboard shortcuts modal", async ({ page }) => {
        const pageErrors = await openSketchApp(page);

        const helpButton = page.locator(
            'button[aria-label="Keyboard Shortcuts"]',
        );
        const modal = page.locator("dialog.modal", {
            hasText: "Keyboard Shortcuts",
        });

        await expect(modal).not.toHaveAttribute("open", "");
        await helpButton.click();
        await expect(modal).toBeVisible();
        await expect(modal).toContainText("Keyboard Shortcuts");
        await expect(modal).toContainText("Brush tool");
        await expect(modal).toContainText("Undo");
        const githubLink = modal.getByRole("link", {
            name: /GitHub/i,
        });
        await expect(githubLink).toHaveAttribute(
            "href",
            "https://github.com/suna66/simple-sketch",
        );
        await expect(githubLink).toHaveAttribute("target", "_blank");

        await modal.getByText("Close", { exact: true }).click();
        await expect(modal).toBeHidden();

        expect(pageErrors).toEqual([]);
    });

    test("keeps the top toolbar on a single row on tablet portrait viewport (768x1024)", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 768, height: 1024 });
        const pageErrors = await openSketchApp(page);

        const toolbar = page.locator("div.absolute.left-1\\/2");
        await expect(toolbar).toBeVisible();

        const box = await toolbar.boundingBox();
        expect(box).not.toBeNull();
        // Single-row toolbar height is ~54px; multi-row wrapping exceeds 90px.
        expect(box!.height).toBeLessThan(80);
        expect(box!.width).toBeLessThanOrEqual(768);

        expect(pageErrors).toEqual([]);
    });

    test("exposes ViewMenu popover on narrow viewports (< md)", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 640, height: 900 });
        const pageErrors = await openSketchApp(page);

        const viewMenuButton = page.locator(
            'button[aria-label="View Controls"]',
        );
        await expect(viewMenuButton).toBeVisible();

        await viewMenuButton.click();
        const popover = page.locator('div[role="dialog"][aria-label="View Controls"]');
        await expect(popover).toBeVisible();

        // Trigger rotation and zoom from inside the ViewMenu popover.
        await popover.locator('button[title="Rotate Right(R)"]').click();
        await popover.locator('button[aria-label="+"]').click();
        await expect(popover).not.toContainText("53%");

        // Close popover via Escape.
        await page.keyboard.press("Escape");
        await expect(popover).toBeHidden();

        expect(pageErrors).toEqual([]);
    });
});
