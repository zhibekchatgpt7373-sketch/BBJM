"use strict";

const fs = require("node:fs");
const path = require("node:path");

const project = __dirname;
const output = path.join(project, "index.html");
let html = fs.readFileSync(path.join(project, "public/index.html"), "utf8");
const css = fs.readFileSync(path.join(project, "public/styles.css"), "utf8");
const content = fs.readFileSync(path.join(project, "public/content.js"), "utf8");
const app = fs.readFileSync(path.join(project, "public/app.js"), "utf8");
const icon = fs.readFileSync(path.join(project, "public/mark.svg"), "utf8");
const safeScript = (source) => source.replace(/<\/script/gi, "<\\/script");
const apiBase = String(process.env.BBJM_API_BASE || "").trim().replace(/\/+$/, "");
const localDemo = process.env.BBJM_LOCAL_DEMO === "true";

if (!apiBase && !localDemo) throw new Error("Set BBJM_API_BASE to the deployed API URL, or set BBJM_LOCAL_DEMO=true for a browser-local demo build.");

html = html.replace('<link rel="icon" type="image/svg+xml" href="/mark.svg">', `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${Buffer.from(icon).toString("base64")}">`);
html = html.replace('<link rel="stylesheet" href="/styles.css">', `<style>\n${css}\n</style>`);
html = html.replace('  <script defer src="/content.js"></script>\n  <script defer src="/app.js"></script>', "");
html = html.replace("</body>", `  <script>window.BBJM_STATIC_MODE = ${localDemo}; window.BBJM_API_BASE = ${JSON.stringify(apiBase)};</script>\n  <script>\n${safeScript(content)}\n</script>\n  <script>\n${safeScript(app)}\n</script>\n</body>`);

if (html.includes('src="/app.js"') || html.includes('href="/styles.css"')) throw new Error("External app assets remain in the single-file build.");
fs.writeFileSync(output, html, "utf8");
console.log(`Built ${output} (${Buffer.byteLength(html, "utf8")} bytes)`);
