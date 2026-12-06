import { expect, test } from "@playwright/test";
import { drawStroke, openSketchApp } from "../helpers/canvas";

test.describe("Drawing, History, Clear, and Multi-Touch Cancel", () => {
    test("draws a stroke and updates Undo/Redo/Clear states", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const undoButton = page.locator('button[title="Undo (Ctrl+Z)"]');
        const redoButton = page.locator(
            'button[title="Redo (Ctrl+Y / Ctrl+Shift+Z)"]',
        );
        const clearButton = page.locator('button[title="Clear Canvas"]');

        // Initially no history entries exist.
        await expect(undoButton).toBeDisabled();
        await expect(redoButton).toBeDisabled();

        // Draw a stroke on the canvas; TileHistoryManager should enable Undo.
        await drawStroke(page, { x: 450, y: 300 }, { x: 750, y: 480 });
        await expect(undoButton).toBeEnabled();
        await expect(redoButton).toBeDisabled();

        // Undo via button click disables Undo and enables Redo.
        await undoButton.click();
        await expect(undoButton).toBeDisabled();
        await expect(redoButton).toBeEnabled();

        // Redo via button click restores Undo availability.
        await redoButton.click();
        await expect(undoButton).toBeEnabled();
        await expect(redoButton).toBeDisabled();

        // Keyboard Undo (Control+Z) and Redo (Control+Y).
        await page.keyboard.press("Control+z");
        await expect(undoButton).toBeDisabled();
        await expect(redoButton).toBeEnabled();

        await page.keyboard.press("Control+y");
        await expect(undoButton).toBeEnabled();
        await expect(redoButton).toBeDisabled();

        // Clearing the layer resets history stacks.
        await clearButton.click();
        await expect(undoButton).toBeDisabled();
        await expect(redoButton).toBeDisabled();

        expect(pageErrors).toEqual([]);
    });

    test("cancels an active stroke when a second touch pointer starts a gesture", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);
        const undoButton = page.locator('button[title="Undo (Ctrl+Z)"]');
        const canvas = page.locator("canvas#screen");

        await expect(undoButton).toBeDisabled();

        // Simulate a 1-finger touch stroke interrupted by a 2nd touch pointer,
        // triggering BrushEvent -> { type: "cancelStroke" } in the Worker.
        await canvas.evaluate((el) => {
            const origSetPointerCapture = el.setPointerCapture.bind(el);
            // Synthetic PointerEvents are not registered as active native pointers,
            // so stub setPointerCapture for the duration of this dispatch sequence.
            el.setPointerCapture = () => {};

            try {
                const rect = el.getBoundingClientRect();
                const cx = rect.left + rect.width * 0.5;
                const cy = rect.top + rect.height * 0.5;

                const dispatch = (
                    type: string,
                    pointerId: number,
                    clientX: number,
                    clientY: number,
                ): void => {
                    el.dispatchEvent(
                        new PointerEvent(type, {
                            bubbles: true,
                            cancelable: true,
                            pointerId,
                            pointerType: "touch",
                            isPrimary: pointerId === 1,
                            button: 0,
                            buttons: type === "pointerup" ? 0 : 1,
                            clientX,
                            clientY,
                            pressure: 0.7,
                        }),
                    );
                };

                dispatch("pointerdown", 1, cx - 60, cy);
                dispatch("pointermove", 1, cx - 20, cy + 20);
                dispatch("pointerdown", 2, cx + 60, cy);
                dispatch("pointermove", 2, cx + 80, cy + 10);
                dispatch("pointerup", 2, cx + 80, cy + 10);
                dispatch("pointerup", 1, cx - 20, cy + 20);
            } finally {
                el.setPointerCapture = origSetPointerCapture;
            }
        });

        // Wait briefly for worker gpuQueue to process cancelStroke.
        await page.waitForTimeout(400);

        // Cancelled stroke must not be committed to Undo history.
        await expect(undoButton).toBeDisabled();

        // Subsequent normal drawing should still work cleanly.
        await drawStroke(page, { x: 500, y: 320 }, { x: 680, y: 440 });
        await expect(undoButton).toBeEnabled();

        expect(pageErrors).toEqual([]);
    });
});
