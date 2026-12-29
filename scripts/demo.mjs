import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const OUT = "/workspace/quack/tidytable/out";
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: OUT, size: { width: 1280, height: 800 } },
});
const page = await context.newPage();
const video = page.video();

const pause = (ms) => page.waitForTimeout(ms);

await page.goto("http://127.0.0.1:8099/index.html", { waitUntil: "networkidle" });

await page.addStyleTag({
  content: `
    #cap {
      position: fixed; left: 0; right: 0; bottom: 0; z-index: 9999;
      background: rgba(20,23,28,0.92); color: #fff; font: 500 19px/1.4 "Inter", system-ui, sans-serif;
      padding: 16px 26px; letter-spacing: -0.01em; transition: opacity .25s;
    }
    #cap b { color: #ffb454; font-weight: 600; }
    #card {
      position: fixed; inset: 0; z-index: 10000; display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 14px; text-align: center;
      background: #12161b; color: #fff; font-family: "Inter", system-ui, sans-serif;
    }
    #card h1 { font-size: 64px; margin: 0; letter-spacing: -0.03em; }
    #card p { margin: 0; font-size: 22px; color: #a8b1bd; }
    #card .accent { color: #ffb454; }
    .hl { outline: 3px solid #ffb454 !important; outline-offset: 3px; border-radius: 8px; }
  `,
});

async function caption(html) {
  await page.evaluate((text) => {
    let bar = document.getElementById("cap");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "cap";
      document.body.append(bar);
    }
    bar.innerHTML = text;
    bar.style.opacity = "1";
  }, html);
}

async function card(title, sub, ms = 3200) {
  await page.evaluate(
    ({ title, sub }) => {
      let el = document.getElementById("card");
      if (!el) {
        el = document.createElement("div");
        el.id = "card";
        document.body.append(el);
      }
      el.innerHTML = `<h1>${title}</h1><p>${sub}</p>`;
      el.style.display = "flex";
    },
    { title, sub }
  );
  await pause(ms);
  await page.evaluate(() => {
    const el = document.getElementById("card");
    if (el) el.remove();
  });
}

async function highlight(selector, ms = 1600) {
  await page.evaluate((sel) => {
    document.querySelectorAll(".hl").forEach((n) => n.classList.remove("hl"));
    const node = document.querySelector(sel);
    if (node) node.classList.add("hl");
  }, selector);
  await pause(ms);
  await page.evaluate(() => document.querySelectorAll(".hl").forEach((n) => n.classList.remove("hl")));
}

/* 1. Title */
await card("TidyTable", "Messy paste in. Clean data out. <span class='accent'>In the browser, no server.</span>", 3400);

/* 2. The messy paste */
await caption("<b>Start with a messy paste</b> - CSV, TSV, a Markdown table, or a block copied out of a spreadsheet.");
await pause(1400);
await page.click("#sample");
await pause(1200);
await caption("Four date formats, unquoted thousands separators, ragged spaces, a duplicate row, a blank row.");
await pause(2400);

/* 3. What it did */
await caption("It reads the delimiter, repairs rows an unquoted comma split, and infers every column type.");
await highlight("#parse-note", 2200);
await page.evaluate(() => document.querySelector(".table-wrap").scrollIntoView({ block: "center" }));
await pause(800);
await caption("Dates are ISO. Amounts are numbers. The duplicate row is gone.");
await highlight("#stats", 2400);

/* 4. Steps */
await page.evaluate(() => window.scrollTo(0, 0));
await caption("<b>Every cleaning step is visible and editable</b> - add, remove, or reorder them.");
await pause(1200);
await page.selectOption("#step-picker", "split");
await pause(1400);
await caption("Add a split on the customer name...");
const lastGroup = page.locator(".arg-group").last();
await lastGroup.locator(".arg").filter({ hasText: "column" }).locator("select").selectOption("Customer");
await pause(1500);
await caption("...and the recipe grows in the URL, ready to replay on next week's file.");
await pause(2000);

/* 5. Exports */
await page.evaluate(() => document.querySelector(".export").scrollIntoView({ block: "center" }));
await caption("<b>Take the clean data anywhere</b>");
await pause(900);
for (const format of ["csv", "json", "markdown", "sql"]) {
  await page.click(`.tab[data-format="${format}"]`);
  await pause(1700);
}

/* 6. Recipe link */
await page.evaluate(() => window.scrollTo(0, 0));
await caption("The recipe link reproduces this exact run on any new paste.");
await page.click("#copy-link");
await pause(1800);
await highlight("#copy-link", 1200);
await page.evaluate(() => document.querySelectorAll(".hl").forEach((n) => n.classList.remove("hl")));

/* 7. End card */
await card(
  "TidyTable",
  "github.com/Misterram143s/tidytable &nbsp;·&nbsp; 22 tests, no dependencies",
  3600
);

await context.close();
await browser.close();
const path = await video.path();
console.log("VIDEO:", path);
