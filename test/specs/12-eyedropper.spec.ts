import { expect, test, type Page } from "@playwright/test";
import { openSketchApp } from "../helpers/canvas";

/**
 * Sets brush hex color and optional alpha percentage (0-100) via the SketchPicker dialog.
 */
async function setColorAndAlpha(
    page: Page,
    hex6: string,
    alphaPercent?: number,
): Promise<void> {
    const colorButton = page.locator('button[title="Color"]');
    await colorButton.click();
    const pickerDialog = page.getByRole("dialog", { name: "Color Picker" });
    await expect(pickerDialog).toBeVisible();

    const hexInput = pickerDialog.locator("input").first();
    await hexInput.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(hex6);
    await expect(colorButton).toHaveAttribute(
        "data-color",
        `#${hex6.toLowerCase()}`,
    );

    if (alphaPercent !== undefined) {
        const alphaInput = pickerDialog.locator("input").last();
        await alphaInput.click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type(String(alphaPercent));
    }

    await page.keyboard.press("Escape");
    await expect(pickerDialog).toBeHidden();
}

/**
 * Draws a closed rectangular lasso box around [x1..x2, y1..y2] relative to canvas.
 */
async function drawLassoBox(
    page: Page,
    box: { x: number; y: number },
    x1: number,
    y1: number,
    x2: number,
    y2: number,
): Promise<void> {
    const corners = [
        { x: x1, y: y1 },
        { x: x2, y: y1 },
        { x: x2, y: y2 },
        { x: x1, y: y2 },
        { x: x1, y: y1 },
    ];
    await page.mouse.move(box.x + corners[0].x, box.y + corners[0].y);
    await page.mouse.down({ button: "left" });
    for (let i = 1; i < corners.length; i++) {
        await page.mouse.move(box.x + corners[i].x, box.y + corners[i].y, {
            steps: 5,
        });
    }
    await page.mouse.up({ button: "left" });
    await page.waitForTimeout(120);
}

/**
 * Parses a #rrggbb hex string into [r, g, b].
 */
function parseHex(hex: string): [number, number, number] {
    const clean = hex.replace("#", "");
    return [
        Number.parseInt(clean.slice(0, 2), 16),
        Number.parseInt(clean.slice(2, 4), 16),
        Number.parseInt(clean.slice(4, 6), 16),
    ];
}

test.describe("Temporary Eyedropper (Alt / Option)", () => {
    test("samples visible multi-layer composited color via Alt and unified menu/I one-shot eyedropper, preserving alpha and tool", async ({
        page,
    }) => {
        const pageErrors = await openSketchApp(page);

        const activeToolButton = page.locator("button[data-active-tool]");
        const previousToolButton = page.locator("button[data-previous-tool]");
        const toolsMenu = page.getByRole("menu", { name: "Tools" });
        const cursor = page.locator("[data-eyedropper]");
        await expect(cursor).toHaveAttribute("data-eyedropper", "false");

        // Holding Alt switches cursor to eyedropper crosshair; releasing restores normal cursor.
        await page.keyboard.down("Alt");
        await expect(cursor).toHaveAttribute("data-eyedropper", "true");
        await page.keyboard.up("Alt");
        await expect(cursor).toHaveAttribute("data-eyedropper", "false");

        // Switch to Lasso Fill mode via unified Tools menu and paint a vivid red box on Layer 1 at center [460..580, 350..450].
        await activeToolButton.click();
        await toolsMenu.getByRole("button", { name: "Lasso Modes" }).click();
        await toolsMenu
            .getByRole("group", { name: "Lasso Modes" })
            .getByRole("menuitem", { name: "Fill" })
            .click();

        const canvas = page.locator("canvas#screen");
        const box = (await canvas.boundingBox())!;

        await setColorAndAlpha(page, "cc2222", 100);
        // Fill twice to saturate paper grain over the target patch.
        await drawLassoBox(page, box, 460, 350, 580, 450);
        await drawLassoBox(page, box, 460, 350, 580, 450);

        // Add Layer 2 and paint a vivid blue box at [620..740, 350..450].
        await page.locator('button[aria-label="Layers"]').click();
        const layerDialog = page.getByRole("dialog", { name: "Layers" });
        await layerDialog.locator('button[aria-label="Add Layer"]').click();
        await page.keyboard.press("Escape");

        await setColorAndAlpha(page, "2244dd", 100);
        await drawLassoBox(page, box, 620, 350, 740, 450);
        await drawLassoBox(page, box, 620, 350, 740, 450);

        // Switch to Pencil, set neutral dark gray + 50% alpha (AC-002).
        await page.keyboard.press("b");
        await setColorAndAlpha(page, "222226", 50);
        const colorButton = page.locator('button[title="Color"]');
        await expect(colorButton).toHaveAttribute("data-alpha", "0.50");

        // AC-002 & AC-003: Alt + press & drag from red patch (Layer 1) to blue patch (Layer 2).
        await page.keyboard.down("Alt");
        await page.mouse.move(box.x + 520, box.y + 400);
        await page.mouse.down({ button: "left" });

        // Live color preview ring becomes visible while picking.
        const previewRing = page.locator("[data-eyedropper-preview]");
        await expect(previewRing).toBeVisible();

        // Wait for sampled red color from Layer 1.
        await expect
            .poll(async () => {
                const hex = (await colorButton.getAttribute("data-color")) ?? "";
                const [r, g, b] = parseHex(hex);
                return r > 180 && g < 120 && b < 120;
            })
            .toBe(true);

        // Alpha 0.50 is preserved.
        await expect(colorButton).toHaveAttribute("data-alpha", "0.50");

        // Drag into blue patch on Layer 2 -> continuously updates to blue.
        await page.mouse.move(box.x + 680, box.y + 400, { steps: 6 });
        await expect
            .poll(async () => {
                const hex = (await colorButton.getAttribute("data-color")) ?? "";
                const [r, g, b] = parseHex(hex);
                return b > 180 && r < 120;
            })
            .toBe(true);

        await page.mouse.up({ button: "left" });
        await expect(previewRing).toBeHidden();

        // Hide Layer 2 -> Alt+click over [680, 400] now samples paper #f8f7f3 instead of hidden blue (AC-003 & AC-006).
        await page.keyboard.up("Alt");
        await page.locator('button[aria-label="Layers"]').click();
        await layerDialog
            .locator('button[aria-label="Hide Layer"]')
            .first()
            .click();
        await page.keyboard.press("Escape");

        await page.keyboard.down("Alt");
        await page.mouse.click(box.x + 680, box.y + 400);
        await expect(colorButton).toHaveAttribute("data-color", "#f8f7f3");

        // AC-006: Alt+click outside the document (dark left margin x=120) leaves color unchanged (#f8f7f3).
        await page.mouse.click(box.x + 120, box.y + 400);
        await page.waitForTimeout(150);
        await expect(colorButton).toHaveAttribute("data-color", "#f8f7f3");
        await page.keyboard.up("Alt");

        // AC-005: Switch to Eraser, Alt+click red patch -> color updates to red while Eraser stays active.
        await page.keyboard.press("e");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "eraser",
        );

        await page.keyboard.down("Alt");
        await page.mouse.click(box.x + 520, box.y + 400);
        await page.keyboard.up("Alt");

        await expect
            .poll(async () => {
                const hex = (await colorButton.getAttribute("data-color")) ?? "";
                const [r, g, b] = parseHex(hex);
                return r > 180 && g < 120 && b < 120;
            })
            .toBe(true);
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "eraser",
        );

        // One-shot Eyedropper via Tools popover: picks paper color and auto-returns to Eraser without changing previous tool.
        const prevToolBeforeEyedropper =
            await previousToolButton.getAttribute("data-previous-tool");
        await activeToolButton.click();
        await toolsMenu.getByRole("menuitem", { name: /^Eyedropper/ }).click();
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "eyedropper",
        );
        await expect(cursor).toHaveAttribute("data-eyedropper", "true");

        await page.mouse.click(box.x + 680, box.y + 400);
        await expect(colorButton).toHaveAttribute("data-color", "#f8f7f3");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "eraser",
        );
        await expect(cursor).toHaveAttribute("data-eyedropper", "false");
        await expect(previousToolButton).toHaveAttribute(
            "data-previous-tool",
            prevToolBeforeEyedropper!,
        );

        // 'I' shortcut activates one-shot Eyedropper; Escape cancels it cleanly.
        await page.keyboard.press("i");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "eyedropper",
        );
        await page.keyboard.press("Escape");
        await expect(activeToolButton).toHaveAttribute(
            "data-active-tool",
            "eraser",
        );

        // AC-004: Flip horizontally & rotate -> Alt+click on paper still works without errors.
        await page.keyboard.press("h");
        await page.keyboard.press("r");
        await page.keyboard.down("Alt");
        await page.mouse.click(box.x + 640, box.y + 400);
        await page.keyboard.up("Alt");

        // AC-005: Window blur while Alt is held automatically exits eyedropper cursor state.
        await page.keyboard.down("Alt");
        await expect(cursor).toHaveAttribute("data-eyedropper", "true");
        await page.evaluate(() => window.dispatchEvent(new Event("blur")));
        await expect(cursor).toHaveAttribute("data-eyedropper", "false");
        await page.keyboard.up("Alt");

        // AC-007: Help modal documents Alt / Option + Click eyedropper shortcut.
        await page.locator('button[aria-label="Keyboard Shortcuts"]').click();
        const helpModal = page.locator("dialog.modal", {
            hasText: "Keyboard Shortcuts",
        });
        await expect(helpModal).toBeVisible();
        await expect(helpModal).toContainText("Eyedropper");
        await expect(helpModal).toContainText("Alt");
        await expect(helpModal).toContainText("Option");

        expect(pageErrors).toEqual([]);
    });
});
