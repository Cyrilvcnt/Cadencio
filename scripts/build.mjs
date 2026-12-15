import {build} from "esbuild";
import {mkdir, writeFile, readFile, readdir, copyFile, rm} from "node:fs/promises";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";

const root = new URL("../", import.meta.url);
const dist = new URL("./dist/", root);
const siteBuild = process.argv.includes("--sites");
const entryFile = new URL("./dist/entry.js", root);
const files = ["index.html", "app.html", "privacy.html", "guide.html", "a-propos.html", "contact.html", "programme-velo-personnalise.html", "entrainement-velo-debutant.html", "preparer-sortie-longue-velo.html", "style.css", "landing.css", "seo.css", "workout.css", "script.js", "landing.js", "training.js", "marketing.js", "workout.js", "premium-model.js", "premium-ui.js", "rider-ui.js", "onboarding.js", "public-landing.js"];
const heroMedia = ["media/accueil/hero.mp4", "media/accueil/hero-poster.webp"]
  .filter(file => existsSync(new URL(file, root)));
await build({entryPoints:[fileURLToPath(new URL("landing.js",root))],outfile:fileURLToPath(new URL("public-landing.js",root)),bundle:true,format:"iife",platform:"browser",target:"es2020"});
for (const file of await readdir(new URL("./assets/", root))) files.push("assets/" + file);
const bundledFiles = siteBuild ? [...files, ...heroMedia] : files;
const assets = Object.fromEntries(await Promise.all(bundledFiles.map(async file => ["/" + file, (await readFile(new URL(file, root))).toString("base64")])));
if (siteBuild && existsSync(new URL("./dist-source.zip", root))) {
  assets["/sources.zip"] = (await readFile(new URL("./dist-source.zip", root))).toString("base64");
}
await rm(dist, {recursive: true, force: true});
await mkdir(new URL("./server/", dist), {recursive: true});
const source = 'import {createHandler} from "../server/index.js";\nconst assets = ' + JSON.stringify(assets) + ';\nconst fetch = createHandler(path => assets[path] ? Uint8Array.from(atob(assets[path]), char => char.charCodeAt(0)) : null);\nexport default {fetch};\n';
await writeFile(entryFile, source);
const worker = new URL("./server/index.js", dist);
await build({entryPoints: [fileURLToPath(entryFile)], outfile: fileURLToPath(worker), bundle: true, format: "esm", target: "es2022", minify: false, platform: "browser"});
await rm(entryFile);

if (siteBuild) {
  const manifestDir = new URL("./.openai/", dist);
  await mkdir(manifestDir, {recursive: true});
  await copyFile(new URL("./.openai/hosting.json", root), new URL("./hosting.json", manifestDir));
  const schema = new URL("./drizzle/", root);
  const migrations = new URL("./server/migrations/", dist);
  await mkdir(migrations, {recursive: true});
  for (const file of await readdir(schema)) {
    if (file.endsWith(".sql")) await copyFile(new URL(file, schema), new URL(file, migrations));
  }
} else {
  const pages = new URL("./pages/", dist);
  await mkdir(pages, {recursive: true});
  await copyFile(worker, new URL("_worker.js", pages));
  await mkdir(new URL("assets/", pages), {recursive: true});
  if (heroMedia.length) await mkdir(new URL("media/accueil/", pages), {recursive: true});
  for (const file of [...files, ...heroMedia]) await copyFile(new URL(file, root), new URL(file, pages));
}
console.log(siteBuild ? "Worker Sites compilé dans dist/server." : "Worker Cloudflare Pages compilé dans dist/pages.");
