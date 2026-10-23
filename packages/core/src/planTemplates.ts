/**
 * Plan templates: a named way of looking after money, with the mind-set behind it, what it asks of the person,
 * the mix it aims for, and a few guardrails that are checked against their real figures.
 *
 * Seven are built in (each traced to a published source, with the long-run figures shown as approximate and
 * period-dependent). A person can add their own: they answer a few questions about how they feel about money and
 * `designTemplate` turns the answers into a template, the same way every time.
 *
 * Nothing here is advice. The plan page carries PLAN_DISCLAIMER beside every template.
 */
import { z } from "zod";
import { type AssetClass, blendedReturn, type Plan, type PlanAssumptions } from "./plan.js";

export type GuardMetric =
  | "emergencyMonths"
  | "savingsRatePct"
  | "debtServiceRatioPct"
  | "equitySharePct"
  | "debtSharePct"
  | "goldSharePct"
  | "cashSharePct";

export interface Guardrail {
  id: string;
  title: string;
  metric: GuardMetric;
  op: "gte" | "lte";
  value: number;
  /** why the rule is part of this way of investing, in plain words */
  why: string;
}

export interface TemplateSource {
  title: string;
  url?: string;
}

export interface PlanTemplate {
  /** a short name for built-ins, a uuid for ones a person made */
  id: string;
  builtIn: boolean;
  name: string;
  tagline: string;
  /** who or what it comes from, and how closely this follows it */
  origin: string;
  /** the mind-set it rewards, in the second person */
  psychology: string;
  /** what it asks of the person, as habits */
  asks: string[];
  suits: string[];
  notFor: string[];
  /** the mix of the invested pool it aims for, in percent adding to 100; null = follows the time span */
  allocation: Record<AssetClass, number> | null;
  /** settings it applies when chosen (the person can still change them) */
  assumptions: Partial<Omit<PlanAssumptions, "returns">> & { returns?: Partial<Record<AssetClass, number>> };
  guardrails: Guardrail[];
  history: {
    summary: string;
    /** approximate long-run yearly return of the real-world version, low and high of the figures found */
    approxReturnPct: [number, number] | null;
    caveat: string;
  };
  sources: TemplateSource[];
}

const mix = (m: Partial<Record<AssetClass, number>>): Record<AssetClass, number> => ({
  cash: 0,
  debt: 0,
  gold: 0,
  silver: 0,
  equity: 0,
  property: 0,
  ...m,
});

const CAVEAT =
  "Approximate, from secondary sources, and it changes with the dates chosen. Past returns are not a forecast, and the projection on this page uses the return assumptions you can see and edit.";

export const BUILT_IN_TEMPLATES: readonly PlanTemplate[] = [
  {
    id: "life-stage",
    builtIn: true,
    name: "Life-stage plan",
    tagline: "The mix follows how soon you need the money.",
    origin:
      "Built into Financiere. It is the ordinary 'glide path' idea used by retirement funds: the further away the goal, the more growth; the nearer, the more safety.",
    psychology:
      "You trust a simple rule more than your own timing. Money you need soon stays safe, money you need in many years can ride out the swings, and you would rather follow a sensible default than design your own.",
    asks: [
      "Tell the plan how far ahead you are looking",
      "Keep six months of spending as an emergency fund",
      "Look at it once a year, not once a day",
    ],
    suits: ["First-time planners", "People who want a sound default and nothing to tune"],
    notFor: ["People with a strong view on one style of investing (try the others)"],
    allocation: null,
    assumptions: { emergencyMonths: 6 },
    guardrails: [
      {
        id: "emergency",
        title: "Emergency fund of six months",
        metric: "emergencyMonths",
        op: "gte",
        value: 6,
        why: "A job loss or illness should never force you to sell investments at a bad time.",
      },
      {
        id: "saving",
        title: "Save at least 15% of income",
        metric: "savingsRatePct",
        op: "gte",
        value: 15,
        why: "Saving rate moves the outcome more than the choice of fund.",
      },
      {
        id: "debt",
        title: "Loan repayments under 35% of income",
        metric: "debtServiceRatioPct",
        op: "lte",
        value: 35,
        why: "Above this, one bad month turns into borrowing.",
      },
    ],
    history: {
      summary:
        "Its return is whatever your mix for the chosen span earns; the projection shows it with the assumptions on this page.",
      approxReturnPct: null,
      caveat: CAVEAT,
    },
    sources: [],
  },
  {
    id: "fortress",
    builtIn: true,
    name: "Fortress balance sheet",
    tagline: "Be able to survive anything first, then invest the rest.",
    origin:
      "Inspired by the phrase 'fortress balance sheet' in Jamie Dimon's JPMorgan Chase shareholder letters (a bank that keeps far more capital and cash than it needs). Applying it to a household is our reading of the idea, not advice Dimon gave to individuals.",
    psychology:
      "You sleep best knowing that no single bad year, a lost job, a hospital stay or a market crash, can force you to sell anything or borrow. You accept a lower return in exchange for never being forced to act.",
    asks: [
      "Keep twelve months of spending in cash before you invest",
      "Keep loan repayments under a fifth of income",
      "Carry real cover: life cover of about 15 times yearly income and a year of health cover",
      "Add to investments in calm times; rebalance once a year",
    ],
    suits: [
      "Families on one income, business owners and freelancers whose income is uneven",
      "Anyone who has been hurt by a job loss or a crash",
      "People who value sleep over the last percent of return",
    ],
    notFor: ["People who would be frustrated watching cash sit idle while markets rise"],
    allocation: mix({ cash: 10, debt: 35, equity: 35, gold: 15, property: 5 }),
    assumptions: {
      emergencyMonths: 12,
      termCoverMultiple: 15,
      healthCoverMonths: 12,
      withdrawalRatePct: 3,
      riskProfile: "conservative",
    },
    guardrails: [
      {
        id: "emergency",
        title: "Twelve months of spending in cash",
        metric: "emergencyMonths",
        op: "gte",
        value: 12,
        why: "The fortress is the cash that means you never have to sell.",
      },
      {
        id: "debt",
        title: "Loan repayments under 20% of income",
        metric: "debtServiceRatioPct",
        op: "lte",
        value: 20,
        why: "Fixed repayments are the first thing to break in a bad year.",
      },
      {
        id: "saving",
        title: "Save at least 15% of income",
        metric: "savingsRatePct",
        op: "gte",
        value: 15,
        why: "Reserves are built by saving, not by returns.",
      },
      {
        id: "equity",
        title: "Shares no more than 45% of invested money",
        metric: "equitySharePct",
        op: "lte",
        value: 45,
        why: "Keeps a crash survivable without selling.",
      },
    ],
    history: {
      summary:
        "There is no fixed return: the aim is resilience. A mix like this has historically earned a little less than an all-shares portfolio and fallen much less in crashes.",
      approxReturnPct: null,
      caveat: CAVEAT,
    },
    sources: [
      {
        title: "JPMorgan Chase CEO letter to shareholders (2020)",
        url: "https://www.jpmorganchase.com/content/dam/jpmc/jpmorgan-chase-and-co/investor-relations/documents/ceo-letter-to-shareholders-2020.pdf",
      },
    ],
  },
  {
    id: "patient-compounder",
    builtIn: true,
    name: "Patient compounder",
    tagline: "Own the whole market cheaply and hold for decades.",
    origin:
      "Warren Buffett's stated advice for ordinary investors: put 90% in a very low-cost S&P 500 index fund and 10% in short-term government bonds. He set this out in Berkshire's 2013 shareholder letter as the instruction for his wife's inheritance.",
    psychology:
      "Markets move money from the impatient to the patient. You treat a price fall as a sale, never as a signal to leave, and you do not need to be clever, only to stay.",
    asks: [
      "Invest every month automatically, whatever the news",
      "Sit through falls of 30 to 50% without selling",
      "Keep costs very low: index funds, not tips",
      "Keep a separate emergency fund so you never sell shares in a bad year",
    ],
    suits: ["A horizon of 15 years or more", "A steady income", "People who stay calm when prices fall"],
    notFor: [
      "Anyone who may need this money in under 7 to 10 years",
      "People who check balances daily and feel the urge to act",
    ],
    allocation: mix({ equity: 90, debt: 10 }),
    assumptions: {
      emergencyMonths: 6,
      withdrawalRatePct: 3.5,
      riskProfile: "growth",
      returns: { equity: 11 },
    },
    guardrails: [
      {
        id: "equity",
        title: "At least 80% in shares",
        metric: "equitySharePct",
        op: "gte",
        value: 80,
        why: "The approach only works if most of the money is in the market for a long time.",
      },
      {
        id: "saving",
        title: "Save at least 20% of income",
        metric: "savingsRatePct",
        op: "gte",
        value: 20,
        why: "With nothing to time, the amount you put in is the lever you control.",
      },
      {
        id: "emergency",
        title: "Emergency fund of six months",
        metric: "emergencyMonths",
        op: "gte",
        value: 6,
        why: "So a bad year never forces you to sell shares.",
      },
    ],
    history: {
      summary:
        "The S&P 500 has compounded at roughly 10 to 10.5% a year in dollars since 1957 including dividends, with falls of 30 to 50% on the way. Berkshire Hathaway under Buffett compounded near 20% a year from 1965, but that is one exceptional record, not what an index fund gives. In India the Nifty 50 total return has been roughly 11 to 12.5% a year over twenty years, depending on the dates.",
      approxReturnPct: [10, 12.5],
      caveat: CAVEAT,
    },
    sources: [
      {
        title: "Buffett's 90/10 instruction (Yahoo Finance)",
        url: "https://finance.yahoo.com/news/warren-buffett-said-90-wifes-102500696.html",
      },
      {
        title: "Berkshire against the S&P 500 since 1965 (Motley Fool)",
        url: "https://www.fool.com/investing/2024/01/14/buffett-index-fund-may-grow-wealth-over-time",
      },
      {
        title: "Nifty 20-year CAGR (Finnovate)",
        url: "https://www.finnovate.in/learn/blog/nifty-20-year-cagr-below-10-percent-history",
      },
    ],
  },
  {
    id: "index-and-forget",
    builtIn: true,
    name: "Index and forget",
    tagline: "Own everything at the lowest cost and stay the course.",
    origin:
      "John C. Bogle, founder of Vanguard, in The Little Book of Common Sense Investing. The market gives you its return minus your costs, so cost is the one thing you control. A 60/40 shares-and-bonds mix is the classic starting point.",
    psychology:
      "You accept that you cannot reliably beat the market, and that most of what separates people's results is cost and behaviour. You choose boring on purpose.",
    asks: [
      "Use broad, low-cost index funds (yearly cost well under 0.5%)",
      "Set the mix once; rebalance once a year or when it drifts five points",
      "Never time the market or chase last year's winner",
      "Move slowly towards more bonds as you get older",
    ],
    suits: ["People who want the least work", "Anyone burnt by fees, tips or picking funds"],
    notFor: ["People who enjoy choosing stocks or want to try to beat the market"],
    allocation: mix({ equity: 60, debt: 40 }),
    assumptions: { emergencyMonths: 6, riskProfile: "balanced" },
    guardrails: [
      {
        id: "equity-low",
        title: "Shares at least 50% of invested money",
        metric: "equitySharePct",
        op: "gte",
        value: 50,
        why: "Below this the growth the plan counts on is missing.",
      },
      {
        id: "equity-high",
        title: "Shares no more than 70% of invested money",
        metric: "equitySharePct",
        op: "lte",
        value: 70,
        why: "Above this, a bad year is a bigger fall than the plan was built for.",
      },
      {
        id: "saving",
        title: "Save at least 15% of income",
        metric: "savingsRatePct",
        op: "gte",
        value: 15,
        why: "A cheap, simple portfolio still has to be fed.",
      },
    ],
    history: {
      summary:
        "A 60/40 mix has earned roughly 9 to 10% a year in dollars over the last fifty years, with shallower falls than shares alone. Bogle's argument is arithmetic: costs come straight out of the return you keep, every year, whatever the market does.",
      approxReturnPct: [8, 10],
      caveat: CAVEAT,
    },
    sources: [
      { title: "John C. Bogle, The Little Book of Common Sense Investing" },
      {
        title: "All Weather against a 60/40 benchmark, 50-year backtest (Of Dollars and Data)",
        url: "https://ofdollarsanddata.com/ray-dalio-all-weather-portfolio/",
      },
    ],
  },
  {
    id: "all-seasons",
    builtIn: true,
    name: "All seasons",
    tagline: "Be ready for growth, recession, inflation and falling prices alike.",
    origin:
      "Ray Dalio and Bridgewater's All Weather idea: balance risk across four economic 'seasons' rather than predict the next one. Public versions hold about 30% shares, 55% bonds and 15% gold and commodities; silver stands in for commodities here.",
    psychology:
      "You do not believe anyone can forecast the economy, including you. You hold something that does well in each season and never bet the house on one.",
    asks: [
      "Hold all of it, including the part that is losing this year",
      "Rebalance once a year: sell what rose, buy what fell",
      "Accept that it will trail an all-shares portfolio in boom years",
    ],
    suits: [
      "Retirees and people close to retirement",
      "People who fear one big loss more than they fear missing a boom",
    ],
    notFor: [
      "People who would abandon it after a year of lagging",
      "Anyone chasing the highest possible growth",
    ],
    allocation: mix({ equity: 30, debt: 55, gold: 8, silver: 7 }),
    assumptions: { emergencyMonths: 6, withdrawalRatePct: 3.5, riskProfile: "conservative" },
    guardrails: [
      {
        id: "equity",
        title: "Shares no more than 40%",
        metric: "equitySharePct",
        op: "lte",
        value: 40,
        why: "Shares are only one of the four seasons.",
      },
      {
        id: "debt",
        title: "Bonds and deposits at least 40%",
        metric: "debtSharePct",
        op: "gte",
        value: 40,
        why: "They carry the plan through recessions and falling prices.",
      },
      {
        id: "emergency",
        title: "Emergency fund of six months",
        metric: "emergencyMonths",
        op: "gte",
        value: 6,
        why: "So the mix is never sold in a hurry.",
      },
    ],
    history: {
      summary:
        "Backtests since 1970 give about 9.5% a year against 9.6% for a 60/40 mix, with smaller falls. From 1984 one backtest gives about 8.25% a year with a worst fall near 22%. Bridgewater's own fund has returned about 7.5% a year since 1996. Different dates and weights give different answers.",
      approxReturnPct: [7.5, 9.5],
      caveat: CAVEAT,
    },
    sources: [
      {
        title: "Ray Dalio All Weather Portfolio (Of Dollars and Data)",
        url: "https://ofdollarsanddata.com/ray-dalio-all-weather-portfolio/",
      },
      {
        title: "Ray Dalio All Weather Portfolio backtest (AlphaCubator)",
        url: "https://www.alphacubator.com/portfolios/16/Ray-Dalio-All-Weather-Portfolio",
      },
    ],
  },
  {
    id: "four-quarters",
    builtIn: true,
    name: "Four quarters",
    tagline: "A quarter each in shares, bonds, gold and cash: something always works.",
    origin:
      "Harry Browne's Permanent Portfolio: equal parts for prosperity (shares), falling prices (long bonds), inflation (gold) and tight money (cash).",
    psychology:
      "You want an investment you never have to adjust or worry about, and you are willing to give up the best years to avoid the terrible ones.",
    asks: [
      "Hold equal quarters and rebalance once a year",
      "Do not add or remove pieces because of the news",
      "Hold gold as bonds or digital gold, not jewellery",
    ],
    suits: [
      "People who want a set-and-forget mix",
      "Savers who care most about not losing money in a bad year",
    ],
    notFor: ["Anyone who needs strong growth to reach a goal", "People uncomfortable with a quarter in gold"],
    allocation: mix({ cash: 25, debt: 25, gold: 25, equity: 25 }),
    assumptions: { emergencyMonths: 6, riskProfile: "conservative" },
    guardrails: [
      {
        id: "gold",
        title: "Gold at least 15% of invested money",
        metric: "goldSharePct",
        op: "gte",
        value: 15,
        why: "Gold is the quarter that works when prices rise.",
      },
      {
        id: "equity",
        title: "Shares no more than 35%",
        metric: "equitySharePct",
        op: "lte",
        value: 35,
        why: "Shares are one quarter, not the engine.",
      },
      {
        id: "emergency",
        title: "Emergency fund of six months",
        metric: "emergencyMonths",
        op: "gte",
        value: 6,
        why: "The cash quarter is for the plan; the emergency fund is separate.",
      },
    ],
    history: {
      summary:
        "US data from 1972 shows roughly 8 to 9.4% a year, a worst year near minus 4% against minus 37% for shares alone. Returns have faded in recent decades (about 6.4% a year over 2013 to 2022). In rupees gold has done well over twenty years, but that run is not guaranteed.",
      approxReturnPct: [6.5, 9.5],
      caveat: CAVEAT,
    },
    sources: [
      { title: "The Permanent Portfolio (Monevator)", url: "https://monevator.com/the-permanent-portfolio/" },
      {
        title: "Harry Browne's Permanent Portfolio (Freenance)",
        url: "https://freenance.io/strategies/permanent-portfolio-harry-browne/",
      },
    ],
  },
  {
    id: "india-core",
    builtIn: true,
    name: "Indian household core",
    tagline: "EPF and PPF for safety, a monthly equity SIP for growth, gold for bad times.",
    origin:
      "A common pattern among Indian salaried households, built from instruments most families can already use: EPF and PPF, mutual-fund SIPs and gold bonds. It is not a named investor's system.",
    psychology:
      "You like automatic, tax-friendly habits more than active decisions. Safety first, growth through a monthly SIP, and a little gold for when things go wrong.",
    asks: [
      "Keep EPF and PPF contributions running",
      "Start a monthly SIP and raise it every year",
      "Hold gold as sovereign bonds or digital gold, not jewellery",
      "Review once a year",
    ],
    suits: ["Salaried people in India", "Families who want simple, automatic investing"],
    notFor: ["People who cannot use these instruments", "Anyone who wants to trade actively"],
    allocation: mix({ cash: 5, debt: 40, equity: 40, gold: 15 }),
    assumptions: {
      emergencyMonths: 6,
      inflationPct: 6,
      riskProfile: "balanced",
      returns: { debt: 7.5, equity: 12, gold: 9 },
    },
    guardrails: [
      {
        id: "saving",
        title: "Save at least 20% of income",
        metric: "savingsRatePct",
        op: "gte",
        value: 20,
        why: "Automatic saving is the whole method.",
      },
      {
        id: "emergency",
        title: "Emergency fund of six months",
        metric: "emergencyMonths",
        op: "gte",
        value: 6,
        why: "So the SIP never has to be stopped in a bad month.",
      },
      {
        id: "debt",
        title: "Loan repayments under 30% of income",
        metric: "debtServiceRatioPct",
        op: "lte",
        value: 30,
        why: "A long SIP needs room in the monthly budget.",
      },
    ],
    history: {
      summary:
        "Over about twenty years: Nifty 50 total return roughly 11 to 12.5% a year (one 2026 analysis found the latest rolling window below 10%), gold roughly 11 to 15% a year in rupees depending on dates, debt instruments near 7.5%, and consumer inflation about 5 to 6% (an informal estimate).",
      approxReturnPct: [9, 11],
      caveat: CAVEAT,
    },
    sources: [
      {
        title: "Nifty 20-year CAGR (Finnovate)",
        url: "https://www.finnovate.in/learn/blog/nifty-20-year-cagr-below-10-percent-history",
      },
      {
        title: "Gold against Nifty 50 over 20 years (Business Standard)",
        url: "https://www.business-standard.com/amp/finance/personal-finance/11-cagr-in-20-yrs-how-does-gold-compare-against-nifty-50-during-crisis-123110900579_1.html",
      },
    ],
  },
];

export const DEFAULT_TEMPLATE_ID = "life-stage";

export function builtInTemplate(id: string): PlanTemplate | undefined {
  return BUILT_IN_TEMPLATES.find((t) => t.id === id);
}

/** The plan's settings after a template is chosen: the template's values laid over the person's own. */
export function applyTemplateAssumptions(base: PlanAssumptions, t: PlanTemplate): PlanAssumptions {
  const { returns, ...rest } = t.assumptions;
  return { ...base, ...rest, returns: { ...base.returns, ...(returns ?? {}) } };
}

/** What a template is expected to earn on its own mix with these return assumptions (null when it follows the span). */
export function templateBlendedReturn(t: PlanTemplate, a: PlanAssumptions): number | null {
  return t.allocation ? Math.round(blendedReturn(t.allocation, a.returns) * 10) / 10 : null;
}

// ---------------------------------------------------------------------------------------------------------------
// guardrails checked against the person's real figures
// ---------------------------------------------------------------------------------------------------------------

export interface GuardrailResult {
  id: string;
  title: string;
  status: "ok" | "gap" | "info";
  /** what they have now, in words, or null when there is nothing to measure yet */
  have: string | null;
  want: string;
  message: string;
}

const METRIC_UNIT: Record<GuardMetric, string> = {
  emergencyMonths: " months",
  savingsRatePct: "%",
  debtServiceRatioPct: "%",
  equitySharePct: "%",
  debtSharePct: "%",
  goldSharePct: "%",
  cashSharePct: "%",
};

function metricValue(plan: Plan, m: GuardMetric): number | null {
  switch (m) {
    case "emergencyMonths":
      return plan.today.emergencyMonthsHave;
    case "savingsRatePct":
      return plan.today.savingsRatePct;
    case "debtServiceRatioPct":
      return plan.today.debtServiceRatioPct;
    case "equitySharePct":
      return plan.allocation.investedMinor > 0n ? plan.allocation.current.equity : null;
    case "debtSharePct":
      return plan.allocation.investedMinor > 0n ? plan.allocation.current.debt : null;
    case "goldSharePct":
      return plan.allocation.investedMinor > 0n ? plan.allocation.current.gold : null;
    case "cashSharePct":
      return plan.allocation.investedMinor > 0n ? plan.allocation.current.cash : null;
  }
}

/** Each guardrail against the plan: encouraging when met, plain about what is missing when not. */
export function evaluateGuardrails(plan: Plan, t: PlanTemplate): GuardrailResult[] {
  return t.guardrails.map((g) => {
    const v = metricValue(plan, g.metric);
    const unit = METRIC_UNIT[g.metric];
    const want = `${g.op === "gte" ? "at least" : "at most"} ${g.value}${unit}`;
    if (v === null) {
      return {
        id: g.id,
        title: g.title,
        status: "info" as const,
        have: null,
        want,
        message: "Not enough records yet to measure this.",
      };
    }
    const have = `${Math.round(v * 10) / 10}${unit}`;
    const met = g.op === "gte" ? v >= g.value : v <= g.value;
    return {
      id: g.id,
      title: g.title,
      status: met ? ("ok" as const) : ("gap" as const),
      have,
      want,
      message: met
        ? `You meet this (${have}). ${g.why}`
        : `You are at ${have}; this way of investing asks for ${want}. ${g.why}`,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// making your own
// ---------------------------------------------------------------------------------------------------------------

export const TemplateAnswersSchema = z.object({
  name: z.string().trim().min(1).max(60),
  /** the market falls a quarter in a month: what would you really do */
  onCrash: z.enum(["sell", "wait", "buy"]),
  /** the biggest fall in your invested money you could sit through, in percent */
  tolerableFallPct: z.number().int().min(5).max(60),
  /** what matters most */
  priority: z.enum(["safety", "steady", "growth", "surprises"]),
  /** years until you start needing this money */
  yearsAhead: z.number().int().min(1).max(60),
  income: z.enum(["steady", "uneven"]),
  emergencyMonths: z.number().int().min(3).max(24),
  savingsRatePct: z.number().int().min(5).max(70),
  /** things you would never hold */
  avoid: z
    .array(z.enum(["equity", "gold"]))
    .max(2)
    .default([]),
  /** your own words about how you think about money; shown on the template */
  note: z.string().trim().max(400).optional(),
});
export type TemplateAnswers = z.infer<typeof TemplateAnswersSchema>;

const _round5 = (n: number) => Math.round(n / 5) * 5;

/** Turn the answers into a mix. Deterministic: the same answers always give the same template. */
export function designAllocation(a: TemplateAnswers): Record<AssetClass, number> {
  // shares can fall about half in a crash, so the share of shares that keeps the fall tolerable is fall / 50%
  let equity = (a.tolerableFallPct / 50) * 100;
  equity *= a.onCrash === "sell" ? 0.7 : a.onCrash === "buy" ? 1.1 : 1;
  equity *= a.priority === "safety" ? 0.8 : a.priority === "growth" ? 1.1 : 1;
  // money needed soon is not put at risk, however brave the person feels: the span caps it after everything else
  const horizonCap =
    a.yearsAhead < 3 ? 15 : a.yearsAhead < 5 ? 35 : a.yearsAhead < 7 ? 50 : a.yearsAhead < 10 ? 65 : 90;
  equity = a.avoid.includes("equity") ? 0 : Math.min(horizonCap, Math.max(0, Math.floor(equity / 5) * 5));

  let gold = a.avoid.includes("gold")
    ? 0
    : a.priority === "surprises"
      ? 15
      : a.priority === "safety"
        ? 10
        : a.priority === "steady"
          ? 8
          : 5;
  const cash = (a.priority === "safety" ? 10 : 5) + (a.income === "uneven" ? 5 : 0);
  if (equity + gold + cash > 100) gold = Math.max(0, 100 - equity - cash);
  const debt = Math.max(0, 100 - equity - gold - cash);
  return mix({ cash, debt, gold, equity });
}

const PRIORITY_TEXT: Record<TemplateAnswers["priority"], string> = {
  safety: "keeping what you have matters more to you than growing it fast",
  steady: "you want steady progress without drama",
  growth: "you want your money to grow, and you can live with the swings",
  surprises: "you want to be protected from the surprises you cannot foresee",
};
const CRASH_TEXT: Record<TemplateAnswers["onCrash"], string> = {
  sell: "if markets fell sharply you would want to get out",
  wait: "if markets fell sharply you would sit tight",
  buy: "if markets fell sharply you would see a chance to buy more",
};

/** A complete template from a person's answers. The id is supplied by whoever stores it. */
export function designTemplate(a: TemplateAnswers, id: string): PlanTemplate {
  const allocation = designAllocation(a);
  const eq = allocation.equity;
  const uneven = a.income === "uneven";
  const emergency = Math.max(a.emergencyMonths, uneven ? 9 : 0);
  const riskProfile = eq >= 65 ? "growth" : eq <= 30 ? "conservative" : "balanced";
  const guardrails: Guardrail[] = [
    {
      id: "emergency",
      title: `Emergency fund of ${emergency} months`,
      metric: "emergencyMonths",
      op: "gte",
      value: emergency,
      why: uneven
        ? "Your income is uneven, so a longer cushion keeps a thin month from forcing a sale."
        : "So a bad month never forces you to sell investments.",
    },
    {
      id: "saving",
      title: `Save at least ${a.savingsRatePct}% of income`,
      metric: "savingsRatePct",
      op: "gte",
      value: a.savingsRatePct,
      why: "You chose this target; it is the habit your plan rests on.",
    },
    {
      id: "debt",
      title: `Loan repayments under ${uneven ? 25 : 30}% of income`,
      metric: "debtServiceRatioPct",
      op: "lte",
      value: uneven ? 25 : 30,
      why: "Fixed repayments are the first thing to strain in a lean year.",
    },
  ];
  if (eq > 0) {
    guardrails.push({
      id: "equity-high",
      title: `Shares no more than ${Math.min(100, eq + 10)}% of invested money`,
      metric: "equitySharePct",
      op: "lte",
      value: Math.min(100, eq + 10),
      why: `You said the biggest fall you could sit through is ${a.tolerableFallPct}%.`,
    });
    guardrails.push({
      id: "equity-low",
      title: `Shares at least ${Math.max(0, eq - 15)}% of invested money`,
      metric: "equitySharePct",
      op: "gte",
      value: Math.max(0, eq - 15),
      why: "Below this the growth your plan counts on is missing.",
    });
  }
  const horizon = a.yearsAhead === 1 ? "a year" : `${a.yearsAhead} years`;
  return {
    id,
    builtIn: false,
    name: a.name,
    tagline: `Built from your answers: ${eq}% in shares, ${allocation.debt}% in bonds and deposits.`,
    origin: "Made by you from your answers, using the same rules as the built-in templates.",
    psychology: `You told us ${PRIORITY_TEXT[a.priority]}, and ${CRASH_TEXT[a.onCrash]}. The biggest fall you could sit through is about ${a.tolerableFallPct}%, so the mix keeps shares at ${eq}%, and you will need this money in about ${horizon}.${a.note ? ` In your words: "${a.note}"` : ""}`,
    asks: [
      `Save at least ${a.savingsRatePct}% of your income`,
      `Keep ${emergency} months of spending as an emergency fund`,
      "Rebalance once a year, back to this mix",
      a.onCrash === "sell"
        ? "Decide now, in writing, what you will do when markets fall, so the fall does not decide for you"
        : "Do what you told us you would do when markets fall",
    ],
    suits: [`People for whom ${PRIORITY_TEXT[a.priority]}`, `Money needed in about ${horizon}`],
    notFor: ["Anyone whose answers have changed: edit the template rather than ignore it"],
    allocation,
    assumptions: {
      emergencyMonths: emergency,
      riskProfile,
      withdrawalRatePct: eq <= 30 ? 3 : 3.5,
    },
    guardrails,
    history: {
      summary:
        "Your own blend. What it is expected to earn comes from the return assumptions on this page for your mix.",
      approxReturnPct: null,
      caveat: CAVEAT,
    },
    sources: [],
  };
}

/** Stored custom templates are read back through this, so a damaged row can never break the page. */
export const StoredTemplateSchema = z.object({
  id: z.string(),
  builtIn: z.literal(false),
  name: z.string().min(1).max(60),
  tagline: z.string().max(300),
  origin: z.string().max(500),
  psychology: z.string().max(1500),
  asks: z.array(z.string().max(300)).max(12),
  suits: z.array(z.string().max(300)).max(12),
  notFor: z.array(z.string().max(300)).max(12),
  allocation: z
    .record(z.enum(["cash", "debt", "gold", "silver", "equity", "property"]), z.number().min(0).max(100))
    .nullable(),
  assumptions: z.record(z.string(), z.unknown()),
  guardrails: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      metric: z.enum([
        "emergencyMonths",
        "savingsRatePct",
        "debtServiceRatioPct",
        "equitySharePct",
        "debtSharePct",
        "goldSharePct",
        "cashSharePct",
      ]),
      op: z.enum(["gte", "lte"]),
      value: z.number(),
      why: z.string(),
    }),
  ),
  history: z.object({
    summary: z.string(),
    approxReturnPct: z.tuple([z.number(), z.number()]).nullable(),
    caveat: z.string(),
  }),
  sources: z.array(z.object({ title: z.string(), url: z.string().optional() })),
});

/** A stored mix made whole: classes it does not mention are zero. */
export function completeAllocation(
  raw: Partial<Record<AssetClass, number>> | null,
): Record<AssetClass, number> | null {
  return raw ? mix(raw) : null;
}
