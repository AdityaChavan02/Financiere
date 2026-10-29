/**
 * Slot values for the hand-written sentence frames. The frames are written by us; these lists only vary the details
 * (how much, on what, when, who, which account) independently of the wording, the way real requests differ.
 * {m} is a whole money phrase so a frame never double-writes a currency sign.
 */
export const SLOTS = {
  m: ["450 rupees", "Rs 450", "₹450", "450", "four hundred and fifty rupees", "1,299", "Rs. 90", "2k", "10k rupees", "1.5 lakh", "2 lakh", "50", "₹12,000", "3500", "two thousand", "75 rs", "1,50,000", "9999", "five hundred", "25000 rupees", "rs 120", "300 bucks"],
  cat: ["food", "groceries", "petrol", "rent", "travel", "shopping", "medicines", "electricity", "coffee", "auto rickshaw", "movies", "school fees", "dining out", "fuel", "internet", "mobile recharge", "cab rides", "subscriptions", "gym", "clothes", "gifts", "vegetables", "milk", "insurance", "EMI", "eating out", "entertainment"],
  per: ["this month", "last month", "this year", "last year", "last week", "today", "yesterday", "in October", "since January", "this week", "last quarter", "in the last 30 days", "so far this month", "in September", "this financial year"],
  name: ["Swiggy", "Zomato", "Amazon", "Netflix", "Raju", "Priya", "the landlord", "Airtel", "BigBasket", "Uber", "Flipkart", "my maid", "the plumber", "Jio", "LIC", "Ola", "Hotstar", "the electrician"],
  acc: ["HDFC savings", "my salary account", "the credit card", "my cash wallet", "ICICI", "SBI", "Axis bank", "Paytm wallet", "my FD", "the joint account", "Kotak"],
  goal: ["emergency fund", "new phone", "Goa trip", "home down payment", "wedding", "bike", "laptop", "car", "vacation", "kids education", "new fridge"],
  day: ["1st", "5th", "10th", "15th", "20th", "28th", "first of every month", "last day of the month"],
  lang: ["Hindi", "Marathi", "Tamil", "Bengali", "Telugu", "Gujarati", "Kannada", "Malayalam", "Punjabi", "Odia", "Urdu", "English", "Assamese"],
  asset: ["house", "flat", "gold", "car", "land", "plot", "FD", "PPF", "jewellery", "bike"],
  sec: ["Infosys", "Reliance", "TCS", "HDFC Bank", "the Nifty index fund", "my SBI bluechip fund", "gold ETF", "Tata Motors", "Axis Bluechip"],
  qty: ["5", "10", "25", "100", "2", "50"],
  bill: ["broadband", "electricity bill", "rent", "phone bill", "water bill", "credit card bill", "insurance premium", "gym fee", "Netflix", "EMI", "society maintenance", "gas bill", "school fees"],
  rate: ["83", "83.5", "84.2", "7.1", "8.25", "6.5"],
  cur: ["dollar", "USD", "euro", "pound", "dirham"],
};

const pick = (list, r) => list[Math.floor(r() * list.length)];

/** Fill every {slot} in a frame with a random value. Unknown slots are an error so a typo cannot ship. */
export function fill(frame, r) {
  return frame.replace(/\{(\w+)\}/g, (_, k) => {
    if (!SLOTS[k]) throw new Error(`unknown slot {${k}} in: ${frame}`);
    return pick(SLOTS[k], r);
  });
}

export function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** frames -> sentences, `per` fills per frame (one if the frame has no slot), de-duplicated */
export function expand(frames, per, seed = 17) {
  const r = rng(seed);
  const out = [];
  for (const [intent, list] of Object.entries(frames)) {
    const seen = new Set();
    for (const f of list) {
      const n = /\{/.test(f) ? per : 1;
      for (let i = 0; i < n; i++) {
        const text = fill(f, r);
        if (!seen.has(text.toLowerCase())) { seen.add(text.toLowerCase()); out.push({ text, intent }); }
      }
    }
  }
  return out;
}
