/**
 * Builds the India merchant seed from Wikidata (structured data is released under CC0 — see
 * https://www.wikidata.org/wiki/Wikidata:Licensing). Every record keeps its Wikidata item ID, so each name can be
 * traced to its source and checked by a person.
 *
 * Usage: node tools/merchants/fetch-wikidata.mjs
 * Output: data/merchants/wikidata-india-consumer.json
 *
 * Nothing here is categorised as final. `sector` is a coarse hint from the industry label; `review` stays true until a
 * person has checked the name is a consumer-facing brand and the sector is right.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "..", "data", "merchants", "wikidata-india-consumer.json");

// Wikidata: country = India (Q668); industry (P452) whose English label is consumer-facing
const QUERY = `SELECT DISTINCT ?item ?itemLabel ?industryLabel WHERE {
  ?item wdt:P17 wd:Q668 ; wdt:P452 ?industry .
  ?industry rdfs:label ?il .
  FILTER(LANG(?il)="en" && REGEX(?il, "retail|e-commerce|fashion|apparel|clothing|footwear|food|restaurant|telecom|supermarket|grocer|fuel|beverage|cosmetic|jewel|airline|hotel|pharmac|electronics|dairy|confection|watch|furniture|hypermarket|department store|online", "i"))
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} LIMIT 10000`;

// coarse sector hints from the industry label (first match wins). These are hints, not categories.
const SECTORS = [
  [/apparel|clothing|fashion|footwear|watch|jewel/i, "apparel and accessories"],
  [/restaurant|food|beverage|dairy|confection|tea|coffee|ice cream/i, "food and drink"],
  [/supermarket|grocer|hypermarket|department store|retail/i, "retail and grocery"],
  [/e-commerce|online/i, "online retail"],
  [/telecom/i, "telecom"],
  [/pharmac|cosmetic/i, "health and beauty"],
  [/electronics/i, "electronics"],
  [/fuel/i, "fuel"],
  [/airline|hotel/i, "travel"],
  [/furniture/i, "home"],
];

const sectorOf = (industry) => SECTORS.find(([re]) => re.test(industry))?.[1] ?? "unknown";

// Wikidata sometimes times out on a heavy query; retry with a growing pause rather than failing the whole build
async function ask(query) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch("https://query.wikidata.org/sparql", {
      method: "POST",
      headers: {
        Accept: "application/sparql-results+json",
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": "FinanciereMerchantSeed/0.1 (contact: owner)",
      },
      body: new URLSearchParams({ query }),
    });
    if (res.ok) return res.json();
    if (![429, 500, 502, 503, 504].includes(res.status) || attempt === 5) throw new Error(`Wikidata answered ${res.status}`);
    await new Promise((r) => setTimeout(r, attempt * 20_000));
  }
  throw new Error("unreachable");
}

async function main() {
  const data = await ask(QUERY);

  // one record per item; the industries an item has are joined, so no duplicates
  const byItem = new Map();
  for (const b of data.results.bindings) {
    const id = b.item.value.split("/").pop();
    const name = b.itemLabel?.value ?? "";
    if (!name || /^Q\d+$/.test(name)) continue; // unlabelled items are not usable
    const industry = b.industryLabel?.value ?? "";
    const rec = byItem.get(id) ?? { name, wikidataId: id, industries: new Set() };
    if (industry) rec.industries.add(industry);
    byItem.set(id, rec);
  }

  const records = [...byItem.values()]
    .map((r) => {
      const industries = [...r.industries].sort();
      return {
        name: r.name,
        wikidataId: r.wikidataId,
        industries,
        sector: sectorOf(industries.join(" ")),
        source: "Wikidata",
        licence: "CC0",
        review: true,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    JSON.stringify(
      {
        generated: new Date().toISOString().slice(0, 10),
        query: "India (Q668) companies with a consumer-facing industry (P452); see tools/merchants/fetch-wikidata.mjs",
        count: records.length,
        records,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`wrote ${records.length} records to ${out}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
