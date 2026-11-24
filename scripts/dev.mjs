import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {mkdir, readFile} from "node:fs/promises";
import {Readable} from "node:stream";
import {parseArgs} from "node:util";
import {createHandler} from "../server/index.js";
import {localDatabase} from "./local-db.mjs";

const {values} = parseArgs({options: {
  host: {type: "string", default: "127.0.0.1"},
  port: {type: "string", default: "4173"},
  open: {type:"boolean"},
  strictPort: {type: "boolean"},
  "premium-preview": {type: "boolean"}
}});
const runtime = new URL("../.local-data/", import.meta.url);
await mkdir(runtime, {recursive: true});
const db = localDatabase(new URL("cadencio.sqlite", runtime));
const env = {DB: db, LOCAL_PREVIEW: true, PREMIUM_PREVIEW: values["premium-preview"] ? "1" : "0"};
const root = new URL("../", import.meta.url);
const handler = createHandler(async path => {
  try { return await readFile(new URL(path.slice(1), root)); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
});

const server = createServer(async (req, res) => {
  try {
    const allowedRemotePreview = values.host !== "127.0.0.1" && /^[a-z0-9.-]+(?::\d+)?$/i.test(req.headers.host);
    const host = allowedRemotePreview ? req.headers.host : "127.0.0.1:" + values.port;
    const protocol = allowedRemotePreview && req.headers["x-forwarded-proto"] === "https" ? "https:" : "http:";
    const url = new URL(req.url, protocol + "//" + host);
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const response = await handler(new Request(url, {
      method: req.method, headers: req.headers, ...(hasBody ? {body: Readable.toWeb(req), duplex: "half"} : {})
    }), env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(res);
    else res.end();
  } catch (error) {
    console.error(error.name);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

server.listen(Number(values.port), values.host, () => {
  const address = "http://" + values.host + ":" + values.port;
  console.log("Cadencio en local sur " + address);
  if (values.open && process.platform === "win32") {
    const opener=spawn("rundll32.exe", ["url.dll,FileProtocolHandler",address], {detached:true,stdio:"ignore"});
    opener.on("error",()=>console.log("Ouvre cette adresse dans ton navigateur."));
    opener.unref();
  }
});
