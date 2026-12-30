import { readFileSync, readdirSync, mkdirSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { resolve, dirname, basename } from "node:path";
import { createHash } from "node:crypto";
import { crawlMochi, fetchMochiPage, CrawlError, MOCHI_ORIGIN, type CrawlPage } from "../src/lib/mochi-crawl";

const output = resolve(".mochi-crawl");
function writeJson(file: string, value: unknown) {
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}
async function main() {
  const catalogPath = process.argv[2];
  if (!catalogPath) throw new CrawlError("missing_catalog_path");
  const file = resolve(catalogPath);
  const catalog = JSON.parse(readFileSync(file, "utf8"));
  if (catalog.targetOrigin !== "https://learn.mochidemy.com") throw new CrawlError("wrong_catalog");
  mkdirSync(output, { recursive: true });
  const authorization = process.env.MOCHI_AUTHORIZATION;
  if (!authorization) throw new CrawlError("missing_MOCHI_AUTHORIZATION");
  const captureDir = resolve(dirname(file), "../../.captures", basename(dirname(file)));
  let userToken = process.env.MOCHI_USER_TOKEN;
  if (!userToken) {
    for (const name of readdirSync(captureDir).filter(f => /^details-.*\.json$/.test(f)).sort()) {
      const capture = JSON.parse(readFileSync(resolve(captureDir, name), "utf8"));
      for (const e of capture.entries ?? []) {
        if (e.request?.origin !== MOCHI_ORIGIN) continue;
        const value = e.request.query?.find((pair: string[]) => pair[0] === "user_token")?.[1];
        if (typeof value === "string" && value) userToken = value;
      }
    }
  }
  if (!userToken) throw new CrawlError("missing_user_token");
  const privateKey = process.env.MOCHI_PRIVATE_KEY;
  if (!privateKey) throw new CrawlError("missing_MOCHI_PRIVATE_KEY");
  const auth = { authorization, userToken, privateKey };
  const checkpoint = (key: string) => resolve(output, `details-${createHash("sha256").update(key).digest("hex")}.json`);
  let requested = 0;
  const counts = await crawlMochi({
    load(key) {
      const file = checkpoint(key);
      if (!existsSync(file)) return undefined;
      const saved = JSON.parse(readFileSync(file, "utf8"));
      return JSON.parse(Buffer.from(saved.entries[0].response.body.data, "base64").toString("utf8"));
    },
    async request(path, params) {
      if (requested++) await new Promise(r => setTimeout(r, 750));
      return fetchMochiPage(path, params, auth);
    },
    save(key, path, params, page: CrawlPage) {
      // Exclude user-specific top-level data and all authentication query/header values.
      const content = { data: page.data, ...(page.pagination ? { pagination: page.pagination } : {}) };
      writeJson(checkpoint(key), { entries: [{ request: { origin: MOCHI_ORIGIN, pathname: path, query: Object.entries(params) },
        response: { status: 200, body: { encoding: "base64", data: Buffer.from(JSON.stringify(content)).toString("base64") } } }] });
    },
    progress(counts) {
      writeJson(resolve(output, "status.json"), { status: "running", ...counts, requested, updatedAt: new Date().toISOString() });
      if (counts.completedLessons % 10 === 0) console.log(`Đã thu ${counts.completedLessons}/${counts.lessons} bài, ${counts.words} từ.`);
    },
  });
  writeJson(resolve(output, "status.json"), { status: "complete", ...counts, requested, updatedAt: new Date().toISOString() });
  console.log(JSON.stringify(counts));
}

main().catch(error => {
  const reason = error instanceof CrawlError ? error.reason : "local_io_or_data_error";
  mkdirSync(output, { recursive: true });
  writeJson(resolve(output, "status.json"), { status: "blocked", reason, updatedAt: new Date().toISOString() });
  console.error(`Crawl dừng: ${reason}. Response đã lưu được giữ để chạy tiếp; không ghi token vào log.`);
  process.exitCode = 1;
});
