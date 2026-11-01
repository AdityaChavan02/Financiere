/**
 * Demo household for testing the whole app: a 27-year-old, a spouse and two young children in Pune, with a year
 * of ordinary life in the books: salary, EMIs, groceries, school fees, subscriptions, insurance, SIPs, a trip,
 * a refund, a double charge, a foreign account, property, gold and policies.
 *
 * It only speaks to the public API (the same calls the screens make), so it exercises the real rules and
 * proves the app can be driven end to end. Everything is deterministic from a seed, so a run can be compared
 * with the last one. The sign-in below is for local testing only.
 */

export interface DemoApi {
  call(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }>;
}

export const DEMO_LOGIN = {
  email: "aarav.rao@demo.financiere.test",
  password: "Demo-Family-2026-Test!",
  householdName: "Rao family (demo)",
  name: "Aarav Rao",
};

export interface DemoOptions {
  /** ISO date treated as today; the year of history runs up to it. */
  today: string;
  seed?: number;
  /** months of history to create */
  months?: number;
}

export interface DemoSummary {
  email: string;
  transactions: number;
  accounts: number;
  notes: string[];
}

type Json = Record<string, unknown>;

// ------------------------------------------------------------------ small helpers
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDaysIso = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
const addMonthsIso = (s: string, n: number, day?: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m, Math.min(day ?? d.getUTCDate(), dim))));
};
/** rupees to minor units (paise) */
const rs = (rupees: number) => String(Math.round(rupees * 100));
const neg = (rupees: number) => `-${rs(rupees)}`;

export async function seedDemo(api: DemoApi, opts: DemoOptions): Promise<DemoSummary> {
  const rand = mulberry32(opts.seed ?? 20261016);
  const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
  const today = opts.today;
  const months = opts.months ?? 12;
  const notes: string[] = [];
  let txCount = 0;

  const ok = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: unknown) => {
    const r = await api.call(method, url, body);
    if (r.status >= 300) throw new Error(`${method} ${url} -> ${r.status} ${JSON.stringify(r.json)}`);
    return r.json as Json;
  };

  // ---------------------------------------------------------------- sign up or sign in
  const reg = await api.call("POST", "/api/auth/register", {
    householdName: DEMO_LOGIN.householdName,
    name: DEMO_LOGIN.name,
    email: DEMO_LOGIN.email,
    password: DEMO_LOGIN.password,
    currency: "INR",
    acceptNotice: true,
  });
  if (reg.status === 409 || reg.status === 403) {
    await ok("POST", "/api/auth/login", { email: DEMO_LOGIN.email, password: DEMO_LOGIN.password });
    const have = (await ok("GET", "/api/accounts")) as { accounts: unknown[] };
    if (have.accounts.length > 0) {
      notes.push("The demo household already has data; nothing was added.");
      return { email: DEMO_LOGIN.email, transactions: 0, accounts: have.accounts.length, notes };
    }
  } else if (reg.status >= 300) {
    throw new Error(`register -> ${reg.status} ${JSON.stringify(reg.json)}`);
  }

  // the household's own rules: Indian financial year, Pune time zone
  await ok("PATCH", "/api/settings", { set: { timezone: "Asia/Kolkata", fiscalYearStartMonth: 4 } });

  // ---------------------------------------------------------------- the family
  const person = async (b: Json) => ((await ok("POST", "/api/people", b)) as { id: string }).id;
  const aarav = await person({
    name: "Aarav Rao",
    relationship: "self",
    gender: "male",
    dob: addMonthsIso(today, -12 * 27 - 3),
    bloodGroup: "B+",
    details: { pan: "ABCPR1234D", phone: "9800000001" },
  });
  const meera = await person({
    name: "Meera Rao",
    relationship: "spouse",
    gender: "female",
    dob: addMonthsIso(today, -12 * 26 - 7),
    bloodGroup: "O+",
    details: { phone: "9800000002" },
  });
  await person({
    name: "Kabir Rao",
    relationship: "son",
    gender: "male",
    dob: addMonthsIso(today, -12 * 4 - 2),
  });
  await person({
    name: "Anaya Rao",
    relationship: "daughter",
    gender: "female",
    dob: addMonthsIso(today, -14),
  });
  notes.push("Family: Aarav (27), Meera, Kabir (4), Anaya (1).");

  // ---------------------------------------------------------------- accounts
  const start = addMonthsIso(today, -months, 1);
  const account = async (b: Json) =>
    ((await ok("POST", "/api/accounts", b)) as { account: { id: string } }).account.id;
  const salary = await account({
    name: "HDFC Salary account",
    kind: "bank",
    subtype: "savings",
    currency: "INR",
    institution: "HDFC Bank",
    last4: "4821",
    openingBalanceMinor: rs(84_000),
    openingDate: start,
    ownerPersonId: aarav,
  });
  const joint = await account({
    name: "SBI Joint savings",
    kind: "bank",
    subtype: "savings",
    currency: "INR",
    institution: "State Bank of India",
    last4: "7733",
    openingBalanceMinor: rs(145_000),
    openingDate: start,
  });
  const card = await account({
    name: "ICICI Amazon Pay card",
    kind: "credit_card",
    currency: "INR",
    institution: "ICICI Bank",
    last4: "9012",
    openingBalanceMinor: neg(8_400),
    openingDate: start,
    ownerPersonId: aarav,
  });
  const cash = await account({
    name: "Wallet cash",
    kind: "cash",
    currency: "INR",
    openingBalanceMinor: rs(4_000),
    openingDate: start,
  });
  const homeLoan = await account({
    name: "HDFC home loan",
    kind: "loan",
    subtype: "mortgage",
    currency: "INR",
    institution: "HDFC Ltd",
    openingBalanceMinor: neg(3_150_000),
    openingDate: start,
    details: {
      rateBp: 880,
      termMonths: 240,
      startDate: "2023-04-05",
      originalPrincipalMinor: rs(3_400_000),
    },
  });
  const demat = await account({
    name: "Zerodha demat",
    kind: "investment",
    subtype: "brokerage",
    currency: "INR",
    institution: "Zerodha",
    openingBalanceMinor: "0",
    openingDate: start,
    ownerPersonId: aarav,
  });
  const mf = await account({
    name: "Mutual fund SIPs",
    kind: "investment",
    subtype: "mutual_fund",
    currency: "INR",
    institution: "Groww",
    openingBalanceMinor: rs(210_000),
    openingDate: start,
    ownerPersonId: aarav,
  });
  const ppf = await account({
    name: "PPF (SBI)",
    kind: "investment",
    subtype: "ppf",
    currency: "INR",
    institution: "State Bank of India",
    openingBalanceMinor: rs(165_000),
    openingDate: start,
    ownerPersonId: aarav,
  });
  const epf = await account({
    name: "EPF",
    kind: "investment",
    subtype: "epf",
    currency: "INR",
    institution: "EPFO",
    openingBalanceMinor: rs(310_000),
    openingDate: start,
    ownerPersonId: aarav,
  });
  const flat = await account({
    name: "Pune flat (2BHK)",
    kind: "property",
    subtype: "apartment",
    currency: "INR",
    openingBalanceMinor: rs(5_800_000),
    openingDate: start,
  });
  await account({
    name: "Honda City",
    kind: "vehicle",
    currency: "INR",
    openingBalanceMinor: rs(640_000),
    openingDate: start,
  });
  const usd = await account({
    name: "US savings (Wise)",
    kind: "bank",
    subtype: "savings",
    currency: "USD",
    institution: "Wise",
    openingBalanceMinor: "180000",
    openingDate: start,
    ownerPersonId: aarav,
  });
  const private_ = await account({
    name: "Aarav private savings",
    kind: "bank",
    subtype: "savings",
    currency: "INR",
    institution: "Kotak",
    openingBalanceMinor: rs(52_000),
    openingDate: start,
    visibility: "private",
    ownerPersonId: aarav,
  });
  notes.push(
    "Accounts: bank x4, card, cash, loan, demat, mutual funds, PPF, EPF, flat, car, USD account, one private account.",
  );

  // ---------------------------------------------------------------- categories by name
  const catList = (
    (await ok("GET", "/api/categories")) as { categories: { id: string; name: string; kind: string }[] }
  ).categories;
  const cat = (name: string): string | null => catList.find((c) => c.name === name)?.id ?? null;
  const C = {
    salary: cat("Salary") ?? cat("Base salary"),
    bonus: cat("Bonus & incentives"),
    consulting: cat("Services & consulting"),
    interest: cat("Savings account interest"),
    dividends: cat("Dividends"),
    taxRefund: cat("Tax refund"),
    refund: cat("Purchase refunds"),
    cashback: cat("Cashback & rewards"),
    groceries: cat("Groceries"),
    veg: cat("Vegetables & fruits"),
    milk: cat("Milk & dairy"),
    quick: cat("Quick commerce orders"),
    delivery: cat("Food delivery"),
    restaurants: cat("Restaurants"),
    cafes: cat("Cafes & coffee"),
    maintenance: cat("Society maintenance & charges"),
    electricity: cat("Electricity"),
    internet: cat("Internet & broadband"),
    mobile: cat("Mobile phone"),
    fuel: cat("Fuel"),
    cab: cat("Taxi & ride hailing"),
    medical: cat("Doctor consultation"),
    pharmacy: cat("Medicines & pharmacy"),
    school: cat("School fees") ?? cat("Education"),
    childcare: cat("Children & family"),
    shopping: cat("Shopping"),
    clothes: cat("Clothing"),
    electronics: cat("Electronics"),
    subs: cat("Subscriptions"),
    ott: cat("Video streaming"),
    music: cat("Music & audio streaming"),
    insurance: cat("Insurance"),
    travel: cat("Travel"),
    flights: cat("Flights") ?? cat("Travel"),
    hotels: cat("Hotels & stays") ?? cat("Travel"),
    entertainment: cat("Entertainment"),
    gifts: cat("Gifts & donations"),
    misc: cat("Miscellaneous"),
    fees: cat("Fees & charges"),
    cash: cat("Cash withdrawal"),
    personal: cat("Personal care"),
    pets: cat("Pets"),
  };

  const tx = async (
    accountId: string,
    on: string,
    amountMinor: string,
    payee: string,
    categoryId: string | null,
    extra: Json = {},
  ) => {
    if (on > today) return;
    await ok("POST", "/api/transactions", {
      accountId,
      postedOn: on,
      amountMinor,
      payee,
      memo: "",
      categoryId,
      ...extra,
    });
    txCount++;
  };
  const transfer = async (from: string, to: string, on: string, rupees: number, memo = "") => {
    if (on > today) return;
    await ok("POST", "/api/transactions/transfers", {
      fromAccountId: from,
      toAccountId: to,
      postedOn: on,
      amountMinor: rs(rupees),
      memo,
    });
    txCount += 2;
  };

  // ---------------------------------------------------------------- tags and rules
  const tag = async (name: string) => ((await ok("POST", "/api/tags", { name })) as { id: string }).id;
  const tagKids = await tag("Kids");
  const tagTrip = await tag("Goa trip");
  await ok("POST", "/api/rules", {
    name: "Swiggy and Zomato are food delivery",
    conditions: {
      match: "any",
      items: [
        { field: "payee", op: "contains", value: "swiggy" },
        { field: "payee", op: "contains", value: "zomato" },
      ],
    },
    actions: C.delivery ? [{ type: "set_category", categoryId: C.delivery }] : [],
  }).catch(() => {
    notes.push("Rule creation shape differs; skipped the sample rule.");
  });

  // ---------------------------------------------------------------- twelve months of life
  for (let m = 0; m <= months; m++) {
    const first = addMonthsIso(start, m, 1);
    const monthIndex = Number(first.slice(5, 7));
    const on = (day: number) => addMonthsIso(first, 0, day);

    // income
    await tx(salary, on(1), rs(148_500), "Infosys payroll salary", C.salary);
    if (monthIndex === 3) await tx(salary, on(10), rs(125_000), "Infosys annual bonus", C.bonus);
    if (monthIndex === 8) await tx(salary, on(14), rs(18_400), "Income tax refund ITR", C.taxRefund);
    if (m % 3 === 2)
      await tx(salary, on(28), rs(Math.round(between(310, 420))), "HDFC interest credit", C.interest);
    if (m % 2 === 1)
      await tx(
        joint,
        on(12),
        rs(Math.round(between(18_000, 42_000))),
        "Meera freelance design invoice",
        C.consulting,
      );
    if (monthIndex === 6) await tx(salary, on(18), rs(1_850), "Dividend INFY", C.dividends);

    // money moved between own accounts
    await transfer(salary, joint, on(2), 25_000, "Household kitty");
    await transfer(salary, homeLoan, on(5), 24_760, "Home loan EMI");
    await transfer(salary, mf, on(7), 15_000, "SIP");
    await transfer(salary, ppf, on(8), 5_000, "PPF");
    await transfer(salary, card, on(20), Math.round(between(22_000, 34_000)), "Card payment");
    await transfer(salary, cash, on(3), 5_000, "ATM withdrawal");

    // home
    await tx(joint, on(4), neg(4_200), "Magarpatta City society maintenance", C.maintenance);
    await tx(joint, on(9), neg(Math.round(between(1_700, 3_300))), "MSEDCL electricity bill", C.electricity);
    await tx(joint, on(10), neg(1_179), "Airtel Xstream fibre broadband", C.internet);
    await tx(salary, on(11), neg(599), "Jio postpaid Aarav", C.mobile);
    await tx(joint, on(11), neg(599), "Airtel postpaid Meera", C.mobile);
    await tx(joint, on(14), neg(Math.round(between(850, 1_050))), "Mahanagar Gas", C.electricity);

    // food
    for (let w = 0; w < 4; w++) {
      await tx(
        card,
        on(2 + w * 7),
        neg(Math.round(between(1_900, 3_800))),
        pick(["BigBasket", "DMart Pune", "Reliance Smart"]),
        C.groceries,
      );
      await tx(card, on(4 + w * 7), neg(Math.round(between(220, 520))), pick(["Zepto", "Blinkit"]), C.quick);
    }
    await tx(joint, on(13), neg(Math.round(between(1_100, 1_500))), "Amul milk subscription", C.milk);
    for (let k = 0; k < 5; k++)
      await tx(
        card,
        on(1 + Math.floor(between(0, 27))),
        neg(Math.round(between(260, 880))),
        pick(["Swiggy order", "Zomato order", "Swiggy Instamart"]),
        C.delivery,
      );
    await tx(
      card,
      on(16),
      neg(Math.round(between(1_400, 3_200))),
      pick(["Barbeque Nation", "Social Pune", "Paradise Biryani"]),
      C.restaurants,
    );
    await tx(card, on(22), neg(Math.round(between(180, 420))), "Starbucks", C.cafes);

    // transport
    await tx(card, on(6), neg(Math.round(between(1_800, 2_500))), "HP Petrol Pump Kothrud", C.fuel);
    await tx(card, on(21), neg(Math.round(between(1_800, 2_300))), "Indian Oil fuel", C.fuel);
    for (let k = 0; k < 3; k++)
      await tx(
        card,
        on(3 + k * 9),
        neg(Math.round(between(140, 420))),
        pick(["Uber trip", "Ola cab"]),
        C.cab,
      );

    // children and school: fees quarterly, activities monthly
    if (m % 3 === 0)
      await tx(joint, on(8), neg(18_500), "Little Elly Montessori school fees", C.school, {
        tagIds: [tagKids],
      });
    await tx(joint, on(15), neg(2_400), "Kabir swimming classes", C.childcare, { tagIds: [tagKids] });
    await tx(
      card,
      on(19),
      neg(Math.round(between(700, 2_100))),
      pick(["FirstCry", "Hamleys toys", "Pampers diapers Amazon"]),
      C.childcare,
      { tagIds: [tagKids] },
    );

    // health
    if (m % 4 === 1)
      await tx(
        joint,
        on(17),
        neg(Math.round(between(600, 1_500))),
        "Dr. Kulkarni paediatric clinic",
        C.medical,
        { tagIds: [tagKids] },
      );
    await tx(card, on(24), neg(Math.round(between(350, 1_250))), "Apollo Pharmacy", C.pharmacy);

    // shopping and fun
    await tx(
      card,
      on(12),
      neg(Math.round(between(900, 4_800))),
      pick(["Amazon.in order", "Flipkart order", "Myntra"]),
      C.shopping,
    );
    await tx(card, on(18), neg(Math.round(between(350, 900))), "BookMyShow PVR", C.entertainment);
    if (m % 3 === 1)
      await tx(
        card,
        on(25),
        neg(Math.round(between(2_000, 6_500))),
        pick(["Westside", "Zudio", "Max Fashion"]),
        C.clothes,
      );

    // subscriptions
    await tx(card, on(5), neg(649), "Netflix", C.ott);
    await tx(card, on(6), neg(119), "Spotify Premium", C.music);
    await tx(card, on(9), neg(299), "Google One 200GB", C.subs);
    await tx(card, on(23), neg(1_499 / 12), "Amazon Prime (monthly share)", C.subs).catch(() => undefined);
  }

  // annual and one-off events
  const at = (monthsAgo: number, day: number) => addMonthsIso(today, -monthsAgo, day);
  await tx(salary, at(10, 18), neg(14_500), "LIC term plan premium", C.insurance, { kind: "standard" });
  await tx(salary, at(7, 6), neg(22_800), "Star Health family floater premium", C.insurance);
  await tx(salary, at(5, 12), neg(7_950), "ICICI Lombard car insurance renewal", C.insurance);
  await tx(card, at(6, 10), neg(78_500), "Croma MacBook Air", C.electronics, { kind: "one_time" });
  // the Goa trip: December-ish, tagged, flights then hotel then spending
  await tx(card, at(10, 3), neg(26_400), "MakeMyTrip flights Goa", C.flights, { tagIds: [tagTrip] });
  await tx(card, at(10, 3), neg(31_800), "Taj Holiday Village Goa booking", C.hotels, { tagIds: [tagTrip] });
  await tx(cash, at(9, 28), neg(6_200), "Goa local spend", C.travel, { tagIds: [tagTrip] });
  // a refund and a double charge, for the insights to find
  await tx(salary, at(2, 9), "349900", "Amazon refund order return", C.refund);
  await tx(card, addDaysIso(today, -2), neg(1_299), "UPI-GADGET-HUB-1", C.shopping);
  await tx(card, addDaysIso(today, -1), neg(1_299), "UPI-GADGET-HUB-1", C.shopping);
  // an uncategorised pile, so "needs a category" has something to say
  for (const p of ["UPI-9876543210-RAMESH KUMAR", "UPI-ASHA DEVI", "POS 4821 KRISHNA ENTERPRISES"])
    await tx(
      salary,
      addDaysIso(today, -Math.floor(between(2, 20))),
      neg(Math.round(between(150, 900))),
      p,
      null,
    );
  // the private account: a small surprise gift fund
  await tx(private_, addDaysIso(today, -9), neg(8_500), "Anniversary gift jewellery", C.gifts);

  // ---------------------------------------------------------------- foreign money and values over time
  await ok("PUT", "/api/exchange-rates", {
    from: "USD",
    to: "INR",
    date: addDaysIso(today, -3),
    rate: "83.40",
  });
  const value = async (accountId: string, on: string, rupees: number, note = "") =>
    ok("POST", `/api/accounts/${accountId}/valuations`, { valuedOn: on, amountMinor: rs(rupees), note });
  await value(flat, addMonthsIso(today, -10, 1), 5_950_000, "Broker estimate").catch(() =>
    notes.push("valuation shape differs"),
  );
  await value(flat, addDaysIso(today, -20), 6_200_000, "Registry circle rate and broker").catch(
    () => undefined,
  );

  // ---------------------------------------------------------------- investments through the demat account
  const sec = async (b: Json) =>
    (await api.call("POST", "/api/securities", b)).json as { id?: string; security?: { id: string } };
  const holdings: [string, string, number, number, string][] = [
    ["NIFTYBEES", "Nippon Nifty 50 BeES", 40, 245.5, "268.40"],
    ["INFY", "Infosys", 12, 1_420, "1512.30"],
    ["HDFCBANK", "HDFC Bank", 15, 1_560, "1634.00"],
  ];
  for (const [ticker, name, qty, price, last] of holdings) {
    const made = await sec({
      ticker,
      name,
      currency: "INR",
      assetClass: "equity",
      subClass: "stock",
      exchange: "NSE",
    });
    const id = made.id ?? made.security?.id;
    if (!id) {
      notes.push(`Security ${ticker} not created.`);
      continue;
    }
    await ok("POST", `/api/accounts/${demat}/trades`, {
      securityId: id,
      date: addMonthsIso(today, -8, 12),
      side: "buy",
      qty: String(qty),
      price: String(price),
      feeMinor: rs(20),
      settlesCash: false,
    });
    await ok("POST", `/api/securities/${id}/prices`, {
      prices: [{ date: addDaysIso(today, -1), price: last }],
    });
  }

  // ---------------------------------------------------------------- the family ledger
  const prop = await ok("POST", "/api/ledger/properties", {
    name: "Pune flat (2BHK)",
    kind: "home",
    address: "Magarpatta City, Pune",
    valueMinor: rs(6_200_000),
    valueOn: addDaysIso(today, -20),
    purchaseMinor: rs(5_200_000),
    purchasedOn: "2023-04-05",
    accountId: flat,
    personId: aarav,
  });
  await ok("POST", `/api/ledger/properties/${(prop as { id: string }).id}/costs`, {
    label: "Society maintenance",
    amountMinor: rs(4_200),
    frequency: "monthly",
    direction: "pay",
  });
  await ok("POST", "/api/ledger/properties", {
    name: "Plot at Lonavala (investment)",
    kind: "land",
    valueMinor: rs(1_800_000),
    valueOn: addDaysIso(today, -90),
    purchaseMinor: rs(1_200_000),
    purchasedOn: "2022-02-14",
    personId: meera,
  });
  await ok("PUT", "/api/ledger/holding-rates", { rateKey: "gold-24k", onDate: today, rateMinor: "745000" });
  await ok("POST", "/api/ledger/holdings", {
    name: "Wedding gold set",
    kind: "gold",
    quantity: 62,
    unit: "g",
    rateKey: "gold-24k",
    purchaseMinor: rs(280_000),
    purchasedOn: "2021-11-24",
    personId: meera,
    location: "Bank locker, SBI Kothrud",
  });
  await ok("POST", "/api/ledger/holdings", {
    name: "SGB 2.5% series",
    kind: "sgb",
    quantity: 10,
    unit: "g",
    rateKey: "gold-24k",
    purchaseMinor: rs(52_000),
    purchasedOn: "2023-08-16",
    maturesOn: addMonthsIso(today, 60),
  });
  await ok("POST", "/api/ledger/holdings", {
    name: "HDFC fixed deposit",
    kind: "fd",
    quantity: 1,
    unit: "unit",
    unitRateMinor: rs(250_000),
    purchaseMinor: rs(240_000),
    purchasedOn: addMonthsIso(today, -11),
    maturesOn: addMonthsIso(today, 1),
  });
  const policy = async (b: Json) => ok("POST", "/api/ledger/policies", b);
  await policy({
    name: "LIC Tech Term",
    insurer: "LIC",
    kind: "term",
    personId: aarav,
    coverMinor: rs(10_000_000),
    premiumMinor: rs(14_500),
    frequency: "annual",
    nextDueOn: addMonthsIso(today, 2),
    nominee: "Meera Rao",
    startsOn: "2022-06-18",
    endsOn: "2052-06-18",
  });
  await policy({
    name: "Star Health Family Floater",
    insurer: "Star Health",
    kind: "health",
    coverMinor: rs(1_000_000),
    premiumMinor: rs(22_800),
    frequency: "annual",
    nextDueOn: addMonthsIso(today, 5),
    nominee: "",
  });
  await policy({
    name: "ICICI Lombard Honda City",
    insurer: "ICICI Lombard",
    kind: "vehicle",
    premiumMinor: rs(7_950),
    frequency: "annual",
    nextDueOn: addMonthsIso(today, 7),
    nominee: "",
  });
  await ok("POST", "/api/ledger/sinking-funds", {
    name: "Car service and tyres",
    targetMinor: rs(30_000),
    targetOn: addMonthsIso(today, 5),
  });
  const fund = await ok("POST", "/api/ledger/sinking-funds", {
    name: "Anaya's first birthday party",
    targetMinor: rs(45_000),
    targetOn: addMonthsIso(today, 3),
  });
  await ok("POST", `/api/ledger/sinking-funds/${(fund as { id: string }).id}/contributions`, {
    amountMinor: rs(15_000),
    onDate: addDaysIso(today, -15),
    note: "From Meera's freelance income",
  }).catch(() => notes.push("fund contribution shape differs"));
  await ok("POST", "/api/ledger/pending", {
    direction: "receivable",
    counterparty: "Rohan (college friend)",
    description: "Share of the Goa villa",
    amountMinor: rs(12_000),
    dueOn: addDaysIso(today, -6),
  });
  await ok("POST", "/api/ledger/pending", {
    direction: "payable",
    counterparty: "Ramesh electrician",
    description: "Wiring work balance",
    amountMinor: rs(3_500),
    dueOn: addDaysIso(today, 5),
  });

  // ---------------------------------------------------------------- budgets, goals, bills
  const month = today.slice(0, 7);
  const budget = async (categoryId: string | null, rupees: number) => {
    if (!categoryId) return;
    await ok("PUT", "/api/budgets", { month, categoryId, amountMinor: rs(rupees) });
  };
  await budget(C.groceries, 18_000);
  await budget(C.delivery, 4_500);
  await budget(C.restaurants, 4_000);
  await budget(C.fuel, 5_000);
  await budget(C.shopping, 8_000);
  await budget(C.entertainment, 2_000);
  await budget(C.subs, 1_500);
  await budget(C.cab, 1_500);
  await budget(C.childcare, 6_000);

  const goal = async (b: Json) => (await ok("POST", "/api/goals", b)) as { id: string };
  const emergency = await goal({
    name: "Emergency fund (6 months)",
    kind: "maintained",
    targetMode: "months_of_expenses",
    targetMonths: 6,
    targetMinor: rs(500_000),
    accounts: [{ accountId: joint }],
  });
  const education = await goal({
    name: "Kabir and Anaya education",
    targetMinor: rs(2_500_000),
    targetDate: addMonthsIso(today, 12 * 12),
    accounts: [{ accountId: mf, allocatedMinor: rs(120_000) }],
  });
  await goal({
    name: "Bigger car, new",
    targetMinor: rs(900_000),
    targetDate: addMonthsIso(today, 30),
    accounts: [{ accountId: ppf }],
  }).catch(() => undefined);
  for (const [name, target, months2] of [
    ["School fees pot", 150_000, 8],
    ["Higher education pot", 1_800_000, 120],
  ] as const) {
    await ok("POST", `/api/goals/${education.id}/pots`, {
      name,
      targetMinor: rs(target),
      targetDate: addMonthsIso(today, months2),
    }).catch(() => notes.push("pot shape differs"));
  }
  void emergency;

  const series = async (b: Json) => ok("POST", "/api/recurring", b);
  const rec = (
    name: string,
    kind: string,
    rupees: number,
    freq: string,
    day: number,
    accountId: string,
    categoryId: string | null,
    extra: Json = {},
  ) =>
    series({
      name,
      kind,
      accountId,
      categoryId,
      payee: name,
      amountMinor: rs(rupees),
      frequency: freq,
      dayOfMonth: day,
      anchorDate: addMonthsIso(today, -3, day),
      startsOn: addMonthsIso(today, -3, 1),
      notifyDays: 3,
      ...extra,
    });
  await rec("Home loan EMI", "installment", 24_760, "monthly", 5, salary, null);
  await rec("Society maintenance", "bill", 4_200, "monthly", 4, joint, C.maintenance);
  await rec("Electricity MSEDCL", "bill", 2_600, "monthly", 9, joint, C.electricity, {
    amountStrategy: "average",
  });
  await rec("Mahanagar Gas", "bill", 950, "monthly", 14, joint, C.electricity, { amountStrategy: "average" });
  await rec("Airtel fibre", "bill", 1_179, "monthly", 10, joint, C.internet);
  await rec("Netflix", "subscription", 649, "monthly", 5, card, C.ott);
  await rec("Spotify", "subscription", 119, "monthly", 6, card, C.music);
  await rec("Google One", "subscription", 299, "monthly", 9, card, C.subs);
  await rec("Little Elly school fees", "bill", 18_500, "quarterly", 8, joint, C.school, {
    anchorDate: addMonthsIso(start, 9, 8),
  });
  await rec("Salary", "income", 148_500, "monthly", 1, salary, C.salary);
  await rec("Mutual fund SIP", "bill", 15_000, "monthly", 7, salary, null);
  await rec("PPF deposit", "bill", 5_000, "monthly", 8, salary, null);

  // ---------------------------------------------------------------- a board to think on
  await ok("POST", "/api/boards", { name: "Home loan prepayment plan" }).catch(() =>
    notes.push("board shape differs"),
  );

  notes.push(`Transactions created: ${txCount}.`);
  const accountsNow = (await ok("GET", "/api/accounts")) as { accounts: unknown[] };
  // keep unused locals honest
  void usd;
  void epf;
  void cash;
  void meera;
  void aarav;
  return { email: DEMO_LOGIN.email, transactions: txCount, accounts: accountsNow.accounts.length, notes };
}
