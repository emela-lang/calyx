// Uses `examples/todo` in Chrome. Build it first. It needs puppeteer-core:
//   PUPPETEER=<a package.json beside it> CHROME=<path> node test/browser/todo.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../examples/todo");
const puppeteer = createRequire(process.env.PUPPETEER ?? import.meta.filename)("puppeteer-core");
const server = createServer((req, res) => {
  try {
    const file = req.url === "/" ? "index.html" : path.normalize(req.url);
    const body = readFileSync(path.join(root, file));
    res.writeHead(200, { "Content-Type": file.endsWith(".mjs") ? "text/javascript" : "text/html" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));

const browser = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForSelector("li");
  const rows = () => page.$$eval("li", (all) => all.map((li) => `${li.querySelector("input").checked ? "x" : "-"} ${li.innerText.split("\n")[0]}`));
  const left = () => page.$eval(".left", (p) => p.textContent);
  assert.deepEqual(await rows(), ["- water the plants", "x read"]);
  assert.equal(await left(), "1 left");

  // A row that stays keeps its nodes.
  await page.$eval("li", (li) => (li.mark = true));
  await page.type("form input", "write");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("form button").textContent === "Saving");
  assert.equal(await page.$eval("form button", (b) => b.disabled), true);
  await page.waitForFunction(() => document.querySelectorAll("li").length === 3);
  assert.deepEqual(await rows(), ["- water the plants", "x read", "- write"]);
  await page.waitForFunction(() => document.querySelector("form input").value === "");
  assert.equal(await page.$eval("li", (li) => li.mark), true);

  await page.click("li input");
  await page.waitForFunction(() => document.querySelector(".left").textContent === "1 left");
  assert.equal(await page.$eval("li span", (s) => s.className), "done");

  for (let n = 3; n > 0; n--) {
    await page.click("li button");
    await page.waitForFunction((n) => document.querySelectorAll("li").length === n, {}, n - 1);
  }
  await page.waitForSelector(".empty");
  assert.deepEqual(errors, []);
  console.log("ok");
} finally {
  await browser.close();
  server.close();
}
