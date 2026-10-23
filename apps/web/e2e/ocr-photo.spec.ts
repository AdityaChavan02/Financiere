import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

/**
 * Reads a real image on the device: a receipt drawn onto a canvas, uploaded to the Scan page, read by the worker,
 * classified and extracted. Skipped when the reading models are not installed on this server.
 */
test.setTimeout(240_000);

const RECEIPT = [
  "HOTEL SAGAR RATNA",
  "GSTIN: 07AAACS1234F1Z5",
  "Bill No: 4521   Table: 12",
  "Date: 12/10/2026   Time: 20:15",
  "Item            Qty   Rate    Amount",
  "Paneer Tikka     1   280.00   280.00",
  "Butter Naan      4    55.00   220.00",
  "Dal Makhani      1   240.00   240.00",
  "Sub Total                     740.00",
  "CGST @2.5%                     18.50",
  "SGST @2.5%                     18.50",
  "Grand Total                   777.00",
  "Paid by UPI",
  "Thank you, visit again",
];

async function drawReceipt(
  page: Page,
  opts: { rotate?: number; blur?: number; scale?: number },
): Promise<string> {
  const dataUrl = await page.evaluate(
    ({ lines, o }) => {
      const w = 900;
      const h = 80 + lines.length * 52;
      const c = document.createElement("canvas");
      const s = o.scale ?? 1;
      c.width = w * s;
      c.height = h * s;
      const g = c.getContext("2d") as CanvasRenderingContext2D;
      g.scale(s, s);
      g.fillStyle = "#f4f1e8";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#222";
      g.font = "30px 'Courier New', monospace";
      lines.forEach((t, i) => {
        g.fillText(t, 40, 70 + i * 52);
      });
      let out = c;
      if (o.blur) {
        const b = document.createElement("canvas");
        b.width = c.width;
        b.height = c.height;
        const bg = b.getContext("2d") as CanvasRenderingContext2D;
        bg.filter = `blur(${o.blur}px)`;
        bg.drawImage(c, 0, 0);
        out = b;
      }
      if (o.rotate) {
        const r = document.createElement("canvas");
        const swap = o.rotate === 90 || o.rotate === 270;
        r.width = swap ? out.height : out.width;
        r.height = swap ? out.width : out.height;
        const rg = r.getContext("2d") as CanvasRenderingContext2D;
        rg.translate(r.width / 2, r.height / 2);
        rg.rotate((o.rotate * Math.PI) / 180);
        rg.drawImage(out, -out.width / 2, -out.height / 2);
        out = r;
      }
      return out.toDataURL("image/png");
    },
    { lines: RECEIPT, o: opts },
  );
  const file = join(tmpdir(), `receipt-${opts.rotate ?? 0}-${opts.blur ?? 0}-${opts.scale ?? 1}.png`);
  writeFileSync(file, Buffer.from(dataUrl.split(",")[1] as string, "base64"));
  return file;
}

test.beforeEach(async ({ page }) => {
  const login = () =>
    page.request.post("/api/auth/login", {
      headers: { "X-Financer-CSRF": "1" },
      data: { email: "asha@example.com", password: "a-very-long-passphrase" },
    });
  let res = await login();
  if (!res.ok()) {
    await page.request.post("/api/auth/register", {
      headers: { "X-Financer-CSRF": "1" },
      data: {
        householdName: "Test Home",
        name: "Asha Test",
        email: "asha@example.com",
        password: "a-very-long-passphrase",
      },
    });
    res = await login();
  }
  expect(res.ok()).toBeTruthy();
  const m = await page.request.get("/models/ocr/manifest.json");
  test.skip(!m.ok(), "reading models are not installed");
});

for (const [name, opts] of [
  ["clean", {}],
  ["sideways", { rotate: 90 }],
  ["upside down", { rotate: 180 }],
  ["soft focus", { blur: 1.4 }],
  ["small and soft", { scale: 0.55, blur: 0.8 }],
] as const) {
  test(`a ${name} photo of a receipt is read on the device`, async ({ page }) => {
    await page.addInitScript(
      (t) => localStorage.setItem("financer.ocr.tier", t),
      process.env.OCR_TIER ?? "small",
    );
    await page.goto("/scan");
    const file = await drawReceipt(page, opts);
    const t0 = Date.now();
    await page.getByLabel("Choose photos or PDF files").setInputFiles(file);
    await expect(page.getByRole("radiogroup", { name: "Kind of document" })).toBeVisible({
      timeout: 200_000,
    });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const panel = page.getByRole("region", { name: "Check and save" });
    const read = {
      kind: await page.getByRole("radio", { checked: true }).first().innerText(),
      payee: await panel
        .getByLabel(/Paid to/)
        .inputValue()
        .catch(() => ""),
      amount: await panel
        .getByLabel("Amount")
        .inputValue()
        .catch(() => ""),
      date: await panel
        .getByLabel("Date")
        .inputValue()
        .catch(() => ""),
      lines: await page.getByRole("list", { name: "Lines read" }).getByRole("listitem").count(),
    };
    const note = await page
      .getByText(/Read \d+ pages? .* in [\d.]+ s/)
      .first()
      .innerText()
      .catch(() => "");
    console.log(
      `OCR ${process.env.OCR_TIER ?? "auto"} ${name}: total ${secs}s; ${note}; ${JSON.stringify(read)}`,
    );
    expect(read.kind).toBe("Receipt");
    expect(read.amount).toBe("777.00");
    expect(read.payee.toUpperCase()).toContain("SAGAR RATNA");
    expect(read.date).toBe("2026-10-12");
  });
}
