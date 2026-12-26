import { expect, test } from "@playwright/test";
import { drawStroke, openSketchApp } from "../helpers/canvas";

test.describe("OPFS Autosave, Restore, and Project Management", () => {
    test("autosaves canvas and settings to OPFS, shows Saved toast, and restores on reload", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        // Customize paper background, pencil grade, brush size, and color.
        const paperButton = page.locator(
            'button[aria-label="Paper Background"]',
        );
        await paperButton.click();
        await page.getByRole("menuitemradio", { name: "Grid" }).click();

        const gradeButton = page.locator('button[title="pencil grade"]');
        // HB -> B -> 2B
        await gradeButton.click();
        await gradeButton.click();
        await expect(gradeButton).toHaveText("2B");

        const sizeSlider = page.locator('input[type="range"]').first();
        await sizeSlider.fill("28");
        await sizeSlider.blur();

        const colorButton = page.locator('button[title="Color"]');
        await colorButton.click();
        const pickerDialog = page.getByRole("dialog", { name: "Color Picker" });
        const hexInput = pickerDialog.locator("input").first();
        await hexInput.click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("cc3322");
        await page.keyboard.press("Escape");
        await expect(colorButton).toHaveAttribute("data-color", "#cc3322");

        // Draw a stroke -> Save button enters dirty pulsing state; clicking Save clears it.
        const saveButton = page.locator('button[aria-label="Save"]');
        await drawStroke(page, { x: 460, y: 300 }, { x: 740, y: 460 });
        await expect(saveButton).toHaveAttribute("data-dirty", "true", {
            timeout: 10_000,
        });
        await expect(saveButton).toHaveClass(/\bsave-dirty-pulse\b/);
        await saveButton.click();
        const toast = page.locator('[role="status"]');
        await expect(toast).toContainText("Saved", { timeout: 10_000 });
        await expect(saveButton).toHaveAttribute("data-dirty", "false");
        await expect(saveButton).not.toHaveClass(/\bsave-dirty-pulse\b/);

        // Reload the page and verify last opened project settings are restored.
        await page.reload();
        const canvas = page.locator("canvas#screen");
        await expect(canvas).toBeVisible();
        const zoomReadout = page.locator("span", { hasText: /^\d+%$/ }).first();
        await expect(zoomReadout).not.toHaveText("100%", { timeout: 15_000 });

        await expect(paperButton).toHaveAttribute(
            "title",
            "Paper Background: Grid",
        );
        await expect(gradeButton).toHaveText("2B");
        await expect(page.getByText("28px")).toBeVisible();
        await expect(colorButton).toHaveAttribute("data-color", "#cc3322");

        expect(pageErrors).toEqual([]);
    });

    test("creates, lists with thumbnails, switches, and deletes projects in the Projects modal", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const projectsButton = page.locator('button[aria-label="Projects"]');
        const projectsModal = page.locator('dialog[aria-label="Projects"]');

        // Draw first sketch and open Projects modal (which flushes save + thumbnail).
        await drawStroke(page, { x: 480, y: 280 }, { x: 700, y: 420 });
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeEnabled();

        await projectsButton.click();
        await expect(projectsModal).toBeVisible();

        // First project should appear with a thumbnail image and "Current" badge.
        const projectCards = projectsModal.locator('[role="button"]');
        await expect(projectCards).toHaveCount(1);
        await expect(projectCards.first().locator("img")).toBeVisible();
        await expect(projectCards.first()).toContainText("Current");

        // Create a new blank canvas from inside the modal.
        await projectsModal
            .getByRole("button", { name: "New Canvas" })
            .click();
        await expect(projectsModal).toBeHidden();
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeDisabled();

        // Draw on the second project and verify 2 projects appear in the modal.
        await drawStroke(page, { x: 500, y: 360 }, { x: 720, y: 500 });
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeEnabled();

        await projectsButton.click();
        await expect(projectsModal).toBeVisible();
        await expect(projectCards).toHaveCount(2);

        // Two-step delete on the currently active project creates a new blank project.
        const currentCard = projectsModal.locator('[role="button"]', {
            hasText: "Current",
        });
        const deleteBtn = currentCard.locator('button[title="Delete project"]');
        await deleteBtn.click();
        const confirmBtn = currentCard.locator(
            'button[title="Confirm delete"]',
        );
        await expect(confirmBtn).toContainText("Delete?");
        await confirmBtn.click();

        // One project remains in OPFS and active canvas was reset to blank.
        await expect(projectCards).toHaveCount(1);
        await projectsModal.getByText("Close", { exact: true }).click();
        await expect(projectsModal).toBeHidden();
        await expect(
            page.locator('button[title="Undo (Ctrl+Z)"]'),
        ).toBeDisabled();

        expect(pageErrors).toEqual([]);
    });
});
