import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginsRoot = path.resolve(__dirname, "..");
const outDir = path.join(pluginsRoot, "dist");

const IGNORED_DIRS = new Set(["dist", "node_modules", "scripts"]);

/**
 * Recursively collects files under a plugin directory as relative POSIX paths.
 */
function collectFiles(dir, baseDir = dir) {
    const entries = {};
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".")) continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            Object.assign(entries, collectFiles(fullPath, baseDir));
        } else if (entry.isFile()) {
            const rel = path
                .relative(baseDir, fullPath)
                .split(path.sep)
                .join("/");
            entries[rel] = new Uint8Array(fs.readFileSync(fullPath));
        }
    }
    return entries;
}

/**
 * Packages a plugin directory containing manifest.json into a ZIP under plugins/dist/.
 */
function buildPluginZip(dirName) {
    const sourceDir = path.join(pluginsRoot, dirName);
    const files = collectFiles(sourceDir);
    if (!files["manifest.json"]) {
        throw new Error(`Missing manifest.json in ${sourceDir}`);
    }
    const zipped = zipSync(files, { level: 6 });
    const outZipPath = path.join(outDir, `${dirName}.zip`);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outZipPath, zipped);
    console.log(
        `Built plugin ZIP: dist/${dirName}.zip (${zipped.byteLength} bytes)`,
    );
}

const pluginDirs = fs
    .readdirSync(pluginsRoot, { withFileTypes: true })
    .filter(
        (entry) =>
            entry.isDirectory() &&
            !entry.name.startsWith(".") &&
            !IGNORED_DIRS.has(entry.name) &&
            fs.existsSync(path.join(pluginsRoot, entry.name, "manifest.json")),
    )
    .map((entry) => entry.name)
    .sort();

if (pluginDirs.length === 0) {
    throw new Error(`No plugin directories found under ${pluginsRoot}`);
}

for (const dirName of pluginDirs) {
    buildPluginZip(dirName);
}
