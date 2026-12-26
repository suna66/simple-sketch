import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginsRoot = path.resolve(__dirname, "..");
const distDir = path.join(pluginsRoot, "dist");
const targetDir = path.resolve(pluginsRoot, "..", "sketch-app", "public", "plugins");

const BUILTIN_PLUGINS = ["builtin-pencil", "builtin-eraser"];

fs.mkdirSync(targetDir, { recursive: true });

for (const name of BUILTIN_PLUGINS) {
    const srcZip = path.join(distDir, `${name}.zip`);
    if (!fs.existsSync(srcZip)) {
        throw new Error(
            `Missing built plugin ZIP: ${srcZip}. Run "pnpm --dir plugins build" first.`,
        );
    }
    const destZip = path.join(targetDir, `${name}.zip`);
    fs.copyFileSync(srcZip, destZip);
    console.log(
        `Copied built-in plugin: dist/${name}.zip -> ../sketch-app/public/plugins/${name}.zip`,
    );
}
