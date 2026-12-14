import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const pluginsSourceDir = path.join(appRoot, "plugins");
const publicPluginDir = path.join(appRoot, "public", "plugin");
const sampleOutDir = path.join(pluginsSourceDir, "dist");

const BUILTIN_DIRS = ["builtin-pencil", "builtin-eraser"];
const SAMPLE_DIRS = ["sample-tattoo-dot"];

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
            const rel = path.relative(baseDir, fullPath).split(path.sep).join("/");
            entries[rel] = new Uint8Array(fs.readFileSync(fullPath));
        }
    }
    return entries;
}

/**
 * Packages a plugin directory into a ZIP file at the given destination path.
 */
function buildPluginZip(sourceDir, outZipPath) {
    const files = collectFiles(sourceDir);
    if (!files["manifest.json"]) {
        throw new Error(`Missing manifest.json in ${sourceDir}`);
    }
    const zipped = zipSync(files, { level: 6 });
    fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
    fs.writeFileSync(outZipPath, zipped);
    console.log(
        `Built plugin ZIP: ${path.relative(appRoot, outZipPath)} (${zipped.byteLength} bytes)`,
    );
}

fs.mkdirSync(publicPluginDir, { recursive: true });
fs.mkdirSync(sampleOutDir, { recursive: true });

for (const dirName of BUILTIN_DIRS) {
    buildPluginZip(
        path.join(pluginsSourceDir, dirName),
        path.join(publicPluginDir, `${dirName}.zip`),
    );
}

for (const dirName of SAMPLE_DIRS) {
    buildPluginZip(
        path.join(pluginsSourceDir, dirName),
        path.join(sampleOutDir, `${dirName}.zip`),
    );
}
