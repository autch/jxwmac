// ブラウザ版の開発用サーバとビルド。
//
//   node tools/web.ts [--port 8080] [--macros DIR] [--data DIR]
//       開発用サーバ (127.0.0.1 だけで待つ)。main.js は要求のたびに組み直す。
//       --macros・--data のファイルは /local/ から配り、ページは開いたときにそれを A: に読み込む。
//   node tools/web.ts build [--out dist/web]
//       静的なファイル (index.html・main.js) を書き出す。--macros・--data のファイルは含めない。

import * as esbuild from "esbuild";
import * as nfs from "node:fs";
import * as http from "node:http";
import * as npath from "node:path";
import { parseArgs } from "node:util";

const root = npath.resolve(import.meta.dirname, "..");
const entry = npath.join(root, "src/web/main.ts");
const indexHtml = npath.join(root, "web/index.html");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string", default: "8080" },
    macros: { type: "string" },
    data: { type: "string" },
    out: { type: "string", default: "dist/web" },
  },
});

const common: esbuild.BuildOptions = {
  entryPoints: [entry],
  bundle: true,
  format: "esm",
  target: "es2022",
  charset: "utf8",
  logLevel: "warning",
};

if (positionals[0] === "build") {
  const out = npath.resolve(values.out!);
  nfs.mkdirSync(out, { recursive: true });
  await esbuild.build({ ...common, outfile: npath.join(out, "main.js"), minify: true, sourcemap: true });
  nfs.copyFileSync(indexHtml, npath.join(out, "index.html"));
  console.log(`書き出しました: ${out}`);
} else {
  await serve();
}

/** --macros・--data のファイル (サブディレクトリも)。同じパスは --data を優先する。 */
function localFiles(): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (dir: string, rel: string) => {
    for (const e of nfs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const p = npath.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p, r);
      else if (e.isFile()) files.set(r, p);
    }
  };
  for (const d of [values.macros, values.data]) if (d) walk(npath.resolve(d), "");
  return files;
}

async function serve(): Promise<void> {
  const ctx = await esbuild.context({ ...common, write: false, outfile: "main.js", sourcemap: "inline" });
  const hasLocal = !!(values.macros || values.data);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (status: number, type: string, body: string | Uint8Array, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...headers });
      res.end(body);
    };
    try {
      if (url.pathname === "/" || url.pathname === "/index.html") {
        return send(200, "text/html; charset=utf-8", nfs.readFileSync(indexHtml));
      }
      if (url.pathname === "/main.js") {
        const r = await ctx.rebuild();
        return send(200, "text/javascript; charset=utf-8", r.outputFiles![0].contents);
      }
      if (hasLocal && url.pathname === "/local/manifest.json") {
        return send(200, "application/json", JSON.stringify([...localFiles().keys()]));
      }
      if (hasLocal && url.pathname.startsWith("/local/files/")) {
        // 一覧にあるパスだけを返す (ディレクトリの外は読ませない)
        const rel = url.pathname.slice("/local/files/".length).split("/").map(decodeURIComponent).join("/");
        const p = localFiles().get(rel);
        if (p) {
          // 更新日時を A: のファイルに残せるように返す
          const mtime = nfs.statSync(p).mtime.toUTCString();
          return send(200, "application/octet-stream", nfs.readFileSync(p), { "last-modified": mtime });
        }
      }
      send(404, "text/plain; charset=utf-8", "not found");
    } catch (e) {
      send(500, "text/plain; charset=utf-8", String(e instanceof Error ? e.message : e));
    }
  });
  const port = Number(values.port);
  server.listen(port, "127.0.0.1", () => {
    console.log(`http://127.0.0.1:${port}/`);
    if (hasLocal) console.log(`ローカルのファイル: ${localFiles().size} 個`);
  });
}
