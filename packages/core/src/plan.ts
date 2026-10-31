/**
 * The financial plan: given what a household earns, spends, owns and is covered for, show where it is headed over a
 * chosen span of time, what "enough" would be, what protects the family, and the next steps in order of weight.
 *
 * Everything is a plain, inspectable calculation over assumptions the person can change. It is an illustration for
 * planning conversations, not personalised investment advice, and it names asset classes, never products.
 *
 * Money is integer minor units (bigint). Rates are annual percentages as numbers.
 */

export const HORIZONS: { id: string; months: number; label: string }[] = [
  { id: "1m", months: 1, label: "1 month" },
  { id: "3m", months: 3, label: "3 months" },
  { id: "6m", months: 6, label: "6 months" },
  { id: "1y", months: 12, label: "1 year" },
  { id: "3y", months: 36, label: "3 years" },
  { id: "5y", months: 60, label: "5 years" },
  { id: "7y", months: 84, label: "7 years" },
  { id: "10y", months: 120, label: "10 years" },
  { id: "12y", months: 144, label: "12 years" },
  { id: "15y", months: 180, label: "15 years" },
  { id: "20y", months: 240, label: "20 years" },
  { id: "25y", months: 300, label: "25 years" },
  { id: "30y", months: 360, label: "30 years" },
  { id: "40y", months: 480, label: "40 years" },
  { id: "50y", months: 600, label: "50 years" },
  { id: "75y", months: 900, label: "75 years" },
];

export const MAX_HORIZON_MONTHS = 900;

export type AssetClass = "cash" | "debt" | "gold" | "silver" | "equity" | "property";
/** Investment account subtypes that are lending to a government or an insurer: debt, not shares. */
const DEBT_SUBTYPES = new Set(["fd", "rd", "ppf", "epf", "nsc", "ssy", "scss", "life_insurance"]);
const GOLD_SUBTYPES = new Set(["sgb", "gold"]);

/**
 * Which allocation class an account's balance counts in. Bank and cash balances are the plan's liquid money and
 * property is held outside the pool, so those return null. A PPF or EPF is debt, a gold bond is gold, and a
 * demat, mutual fund, NPS or crypto holding is equity.
 */
export function assetClassOfAccount(kind: string, subtype: string): AssetClass | null {
  if (kind === "investment") {
    if (DEBT_SUBTYPES.has(subtype)) return "debt";
    if (GOLD_SUBTYPES.has(subtype)) return "gold";
    return "equity";
  }
  if (kind === "crypto") return "equity";
  return null;
}

export const ASSET_CLASSES: AssetClass[] = ["cash", "debt", "gold", "silver", "equity", "property"];

export type RiskProfile = "conservative" | "balanced" | "growth";

export interface PlanAssumptions {
  inflationPct: number;
  /** how fast monthly saving is stepped up each year, usually income growth */
  incomeGrowthPct: number;
  /** long-run nominal annual return per asset class, in percent */
  returns: Record<AssetClass, number>;
  /** share of the pot that can be spent each year once independent */
  withdrawalRatePct: number;
  emergencyMonths: number;
  /** life cover wanted, as a multiple of yearly income */
  termCoverMultiple: number;
  /** health cover wanted, in months of household spending */
  healthCoverMonths: number;
  riskProfile: RiskProfile;
  /** how far either way, in percentage points a year, the range around the held-mix projection reaches */
  rangePct: number;
  /** the person's own estimate of tax on growth, in percent; 0 shows the projection before tax only */
  taxOnGrowthPct: number;
}

export const DEFAULT_ASSUMPTIONS: PlanAssumptions = {
  inflationPct: 6,
  incomeGrowthPct: 7,
  returns: { cash: 6, debt: 7.5, gold: 8, silver: 7, equity: 12, property: 8 },
  withdrawalRatePct: 3.5,
  emergencyMonths: 6,
  termCoverMultiple: 12,
  healthCoverMonths: 12,
  riskProfile: "balanced",
  rangePct: 2,
  taxOnGrowthPct: 0,
};

export interface PlanInputs {
  monthlyIncomeMinor: bigint;
  monthlyExpenseMinor: bigint;
  /** cash and bank balances that can be reached at once */
  liquidMinor: bigint;
  /** what is held in each asset class (excluding the cash above) */
  holdingsByClass: Record<AssetClass, bigint>;
  /** real estate already owned (a home, land): held outside the pool the plan grows, and not suggested again */
  realEstateMinor?: bigint;
  liabilitiesMinor: bigint;
  monthlyDebtServiceMinor: bigint;
  termCoverMinor: bigint;
  healthCoverMinor: bigint;
  activePolicies: number;
  policiesWithoutNominee: number;
  dependants: number;
  hasWill: boolean;
  /** the extra monthly amount pots and sinking funds are asking for beyond what is going in */
  goalsExtraPerMonthMinor: bigint;
  /** money already earmarked as due inside the horizon (pots and sinking funds) */
  goalsDueInHorizonMinor: bigint;
}

export interface Allocation {
  profile: RiskProfile;
  target: Record<AssetClass, number>;
  current: Record<AssetClass, number>;
  /** money to move or add to reach the target at the invested total today, positive = add */
  deltaMinor: Record<AssetClass, bigint>;
  investedMinor: bigint;
}

export type CheckStatus = "ok" | "gap" | "info";
export interface ProtectionCheck {
  id: string;
  title: string;
  status: CheckStatus;
  haveMinor: bigint | null;
  needMinor: bigint | null;
  detail: string;
}

export interface PlanStep {
  id: string;
  title: string;
  why: string;
  /** a monthly amount to set aside, when the step is about money */
  monthlyMinor: bigint | null;
  /** where in the app to act */
  link: string;
}

export interface ProjectionPoint {
  month: number;
  nominalMinor: bigint;
  realMinor: bigint;
  contributedMinor: bigint;
  independenceNumberMinor: bigint;
}

export interface Plan {
  horizonMonths: number;
  horizonLabel: string;
  today: {
    monthlyIncomeMinor: bigint;
    monthlyExpenseMinor: bigint;
    monthlySurplusMinor: bigint;
    savingsRatePct: number | null;
    liquidMinor: bigint;
    emergencyTargetMinor: bigint;
    emergencyGapMinor: bigint;
    emergencyMonthsHave: number | null;
    liabilitiesMinor: bigint;
    debtServiceRatioPct: number | null;
  };
  allocation: Allocation;
  blendedReturnPct: number;
  /**
   * What the money looks like at the horizon if nothing is moved: grown at the return of the mix actually held today, with a
   * range either side. Null when nothing is invested yet. The tax figure is only the person's own estimate and is null at 0.
   */
  heldMix: {
    returnPct: number;
    rangePct: number;
    lowMinor: bigint;
    midMinor: bigint;
    highMinor: bigint;
    taxOnGrowthPct: number;
    afterTaxMidMinor: bigint | null;
  } | null;
  atHorizon: {
    nominalMinor: bigint;
    realMinor: bigint;
    contributedMinor: bigint;
    growthMinor: bigint;
  };
  independence: {
    annualExpenseTodayMinor: bigint;
    numberTodayMinor: bigint;
    numberAtHorizonMinor: bigint;
    progressPct: number;
    /** years from now at the current pace, null when not within 75 years */
    yearsAtCurrentPace: number | null;
    /** monthly saving needed to be independent exactly at the horizon (first-year amount, stepped up after) */
    monthlyNeededMinor: bigint;
    extraNeededMinor: bigint;
  };
  /** funding of what is already due inside the horizon (short spans) */
  dueInHorizon: { dueMinor: bigint; canSaveMinor: bigint; gapMinor: bigint };
  projection: ProjectionPoint[];
  protection: ProtectionCheck[];
  steps: PlanStep[];
}

export const PLAN_DISCLAIMER =
  "This is an illustration built from your own figures and the assumptions you can see and change. It is not personalised investment advice. Past and assumed returns are not guaranteed. Talk to a registered adviser before acting on any allocation.";

const pct = (n: number) => Math.round(n * 10) / 10;
const monthlyRate = (annualPct: number) => (1 + annualPct / 100) ** (1 / 12) - 1;
const big = (n: number) => BigInt(Math.max(0, Math.round(n)));
const num = (b: bigint) => Number(b);

/** What a sensible mix looks like for a span of time and appetite for swings. Percentages that add to 100. */
export function targetAllocation(months: number, profile: RiskProfile): Record<AssetClass, number> {
  const years = months / 12;
  const equityBase = Math.min(60, Math.max(0, (years - 2) * 5));
  const equity = Math.min(
    75,
    Math.round(equityBase * (profile === "conservative" ? 0.6 : profile === "growth" ? 1.25 : 1)),
  );
  const gold = years < 1 ? 0 : years < 7 ? 10 : profile === "growth" ? 8 : 10;
  const silver = years >= 7 ? 3 : 0;
  const property = years >= 10 ? (profile === "conservative" ? 5 : 10) : 0;
  const cash = years <= 1 ? 80 : years <= 3 ? 25 : 10;
  const debt = Math.max(0, 100 - cash - equity - gold - silver - property);
  const out: Record<AssetClass, number> = { cash, debt, gold, silver, equity, property };
  // if the pieces overshoot (long span, growth), take the excess out of debt first, then cash
  let total = ASSET_CLASSES.reduce((s, c) => s + out[c], 0);
  for (const c of ["debt", "cash"] as const) {
    if (total <= 100) break;
    const cut = Math.min(out[c], total - 100);
    out[c] -= cut;
    total -= cut;
  }
  return out;
}

export function blendedReturn(
  alloc: Record<AssetClass, number>,
  returns: Record<AssetClass, number>,
): number {
  return ASSET_CLASSES.reduce((s, c) => s + (alloc[c] / 100) * returns[c], 0);
}

/** Future value of a starting pot plus a monthly saving that steps up each year. All figures are plain numbers. */
function simulate(
  start: number,
  firstMonthlySaving: number,
  months: number,
  annualReturnPct: number,
  stepUpPct: number,
  onMonth?: (month: number, value: number, contributed: number) => void,
): { value: number; contributed: number } {
  const r = monthlyRate(annualReturnPct);
  let value = start;
  let contributed = 0;
  let saving = firstMonthlySaving;
  for (let m = 1; m <= months; m++) {
    if (m > 1 && (m - 1) % 12 === 0) saving *= 1 + stepUpPct / 100;
    value = value * (1 + r) + saving;
    contributed += saving;
    onMonth?.(m, value, contributed);
  }
  return { value, contributed };
}

export function buildPlan(
  inputs: PlanInputs,
  assumptions: PlanAssumptions,
  horizonMonths: number,
  horizonLabel?: string,
  /** a plan template's own mix, used instead of the one worked out from the span and risk profile */
  options?: { target?: Record<AssetClass, number> | null },
): Plan {
  const months = Math.min(MAX_HORIZON_MONTHS, Math.max(1, Math.round(horizonMonths)));
  const label =
    horizonLabel ??
    HORIZONS.find((h) => h.months === months)?.label ??
    (months % 12 === 0 ? `${months / 12} years` : `${months} months`);
  const a = assumptions;

  // ---- where things stand
  const income = inputs.monthlyIncomeMinor;
  const expense = inputs.monthlyExpenseMinor;
  const surplus = income - expense;
  const emergencyTarget = expense * BigInt(Math.round(a.emergencyMonths));
  const emergencyGap = emergencyTarget > inputs.liquidMinor ? emergencyTarget - inputs.liquidMinor : 0n;
  const investedTotal = ASSET_CLASSES.reduce((s, c) => s + inputs.holdingsByClass[c], 0n);
  const debtRatio = income > 0n ? pct((num(inputs.monthlyDebtServiceMinor) / num(income)) * 100) : null;

  // ---- allocation: target for this span against what is held now
  const target = options?.target ? { ...options.target } : targetAllocation(months, a.riskProfile);
  if ((inputs.realEstateMinor ?? 0n) > 0n && target.property > 0) {
    // already owns real estate: do not tell the household to buy more; the share goes to debt
    target.debt += target.property;
    target.property = 0;
  }
  const current: Record<AssetClass, number> = {
    cash: 0,
    debt: 0,
    gold: 0,
    silver: 0,
    equity: 0,
    property: 0,
  };
  const poolToday =
    investedTotal + (inputs.liquidMinor > emergencyTarget ? inputs.liquidMinor - emergencyTarget : 0n);
  if (poolToday > 0n) {
    for (const c of ASSET_CLASSES) {
      const held =
        inputs.holdingsByClass[c] +
        (c === "cash" && inputs.liquidMinor > emergencyTarget ? inputs.liquidMinor - emergencyTarget : 0n);
      current[c] = pct((num(held) / num(poolToday)) * 100);
    }
  }
  const delta: Record<AssetClass, bigint> = {
    cash: 0n,
    debt: 0n,
    gold: 0n,
    silver: 0n,
    equity: 0n,
    property: 0n,
  };
  for (const c of ASSET_CLASSES) {
    const want = big((target[c] / 100) * num(poolToday));
    const have =
      inputs.holdingsByClass[c] +
      (c === "cash" && inputs.liquidMinor > emergencyTarget ? inputs.liquidMinor - emergencyTarget : 0n);
    delta[c] = want - have;
  }
  const allocation: Allocation = {
    profile: a.riskProfile,
    target,
    current,
    deltaMinor: delta,
    investedMinor: poolToday,
  };
  const blended = blendedReturn(target, a.returns);

  // ---- projection of what is invested, saving the surplus each month
  const start = num(poolToday);
  const saving0 = Math.max(0, num(surplus));
  const years = months / 12;
  const sample = Math.max(1, Math.floor(months / 36));
  const annualExpenseToday = num(expense) * 12;
  const fiAt = (m: number) =>
    (annualExpenseToday * (1 + a.inflationPct / 100) ** (m / 12)) / (a.withdrawalRatePct / 100);
  const projection: ProjectionPoint[] = [
    {
      month: 0,
      nominalMinor: poolToday,
      realMinor: poolToday,
      contributedMinor: 0n,
      independenceNumberMinor: big(fiAt(0)),
    },
  ];
  const end = simulate(start, saving0, months, blended, a.incomeGrowthPct, (m, v, c) => {
    if (m % sample === 0 || m === months) {
      projection.push({
        month: m,
        nominalMinor: big(v),
        realMinor: big(v / (1 + a.inflationPct / 100) ** (m / 12)),
        contributedMinor: big(c),
        independenceNumberMinor: big(fiAt(m)),
      });
    }
  });
  const nominal = end.value;
  const real = nominal / (1 + a.inflationPct / 100) ** years;

  // ---- the same savings left in the mix that is held today, with a range either side and the person's own tax estimate
  let heldMix: Plan["heldMix"] = null;
  if (poolToday > 0n) {
    const heldReturn = blendedReturn(current, a.returns);
    const at = (r: number) => simulate(start, saving0, months, r, a.incomeGrowthPct);
    const mid = at(heldReturn);
    const growth = Math.max(0, mid.value - start - mid.contributed);
    heldMix = {
      returnPct: pct(heldReturn),
      rangePct: a.rangePct,
      lowMinor: big(at(heldReturn - a.rangePct).value),
      midMinor: big(mid.value),
      highMinor: big(at(heldReturn + a.rangePct).value),
      taxOnGrowthPct: a.taxOnGrowthPct,
      afterTaxMidMinor: a.taxOnGrowthPct > 0 ? big(mid.value - (growth * a.taxOnGrowthPct) / 100) : null,
    };
  }

  // ---- independence: the pot that could pay for the household's spending, in the money of that day
  const numberToday = fiAt(0);
  const numberAtHorizon = fiAt(months);
  let yearsAtPace: number | null = null;
  if (numberToday > 0) {
    if (start >= numberToday) yearsAtPace = 0;
    else {
      let found: number | null = null;
      simulate(start, saving0, MAX_HORIZON_MONTHS, blended, a.incomeGrowthPct, (m, v) => {
        if (found === null && v >= fiAt(m)) found = m;
      });
      yearsAtPace = found === null ? null : Math.round((found / 12) * 10) / 10;
    }
  }
  // the pot is linear in the first monthly saving, so the amount that lands exactly on the target is direct
  const withOne = simulate(0, 1, months, blended, a.incomeGrowthPct).value;
  const growthOfStart = simulate(start, 0, months, blended, a.incomeGrowthPct).value;
  const needed = withOne > 0 ? Math.max(0, (numberAtHorizon - growthOfStart) / withOne) : 0;
  const neededMinor = numberToday > 0 ? big(needed) : 0n;
  const extraNeeded = neededMinor > big(saving0) ? neededMinor - big(saving0) : 0n;

  // ---- what is already due inside this span
  const canSave = surplus > 0n ? surplus * BigInt(months) : 0n;
  const dueGap = inputs.goalsDueInHorizonMinor > canSave ? inputs.goalsDueInHorizonMinor - canSave : 0n;

  // ---- protection of the family
  const annualIncome = income * 12n;
  // life cover is for the people who depend on the income: a multiple of yearly income stands in for the value of the earning
  // years, loans are added (they fall on the family), and savings and investments already held are taken off. With nobody
  // depending on the income only the loans need covering.
  const financialAssets = inputs.liquidMinor + investedTotal;
  const incomeNeed = (annualIncome * BigInt(Math.round(a.termCoverMultiple * 10))) / 10n;
  const wanted = inputs.dependants === 0 ? 0n : incomeNeed - financialAssets;
  const termNeed = (wanted > 0n ? wanted : 0n) + inputs.liabilitiesMinor;
  const healthNeed = expense * BigInt(Math.round(a.healthCoverMonths));
  const protection: ProtectionCheck[] = [
    {
      id: "emergency",
      title: "Emergency fund",
      status: expense === 0n ? "info" : emergencyGap === 0n ? "ok" : "gap",
      haveMinor: inputs.liquidMinor,
      needMinor: emergencyTarget,
      detail:
        expense === 0n
          ? "Add some spending to see how many months your cash covers."
          : `${a.emergencyMonths} months of spending kept in cash or a bank account.`,
    },
    {
      id: "term",
      title: "Life cover for the people who depend on you",
      status: income === 0n ? "info" : inputs.termCoverMinor * 10n >= termNeed * 9n ? "ok" : "gap",
      haveMinor: inputs.termCoverMinor,
      needMinor: termNeed,
      detail:
        inputs.dependants === 0
          ? "Nobody depends on the income, so only loans need covering."
          : `About ${a.termCoverMultiple} times a year's income plus loans, less the savings and investments you hold, so the family could carry on if the income stopped.`,
    },
    {
      id: "health",
      title: "Health cover",
      status: expense === 0n ? "info" : inputs.healthCoverMinor >= healthNeed ? "ok" : "gap",
      haveMinor: inputs.healthCoverMinor,
      needMinor: healthNeed,
      detail: `At least ${a.healthCoverMonths} months of household spending, so one illness does not undo the plan.`,
    },
    {
      id: "nominees",
      title: "Nominees on policies",
      status: inputs.activePolicies === 0 ? "info" : inputs.policiesWithoutNominee === 0 ? "ok" : "gap",
      haveMinor: null,
      needMinor: null,
      detail:
        inputs.activePolicies === 0
          ? "No policies recorded yet."
          : inputs.policiesWithoutNominee === 0
            ? "Every active policy names who receives it."
            : `${inputs.policiesWithoutNominee} of ${inputs.activePolicies} active policies have no nominee recorded.`,
    },
    {
      id: "will",
      title: "A will and where it is kept",
      status: inputs.hasWill ? "ok" : "gap",
      haveMinor: null,
      needMinor: null,
      detail: inputs.hasWill
        ? "A will is stored in Documents."
        : "Store your will in Documents so the people who need it can find it.",
    },
    {
      id: "debt",
      title: "Loan payments against income",
      status: debtRatio === null ? "info" : debtRatio <= 40 ? "ok" : "gap",
      haveMinor: inputs.monthlyDebtServiceMinor,
      needMinor: null,
      detail:
        debtRatio === null
          ? "Add your income to see this."
          : `Instalments take ${debtRatio}% of monthly income. Up to 40% is generally considered manageable.`,
    },
  ];

  // ---- next steps, heaviest first
  const steps: PlanStep[] = [];
  if (expense > 0n && emergencyGap > 0n) {
    const per =
      surplus > 0n
        ? emergencyGap / BigInt(Math.max(1, Math.min(12, Math.round(a.emergencyMonths))))
        : emergencyGap;
    steps.push({
      id: "emergency",
      title: "Build the emergency fund first",
      why: `You have ${(num(inputs.liquidMinor) / num(expense)).toFixed(1)} months of spending in cash; the plan assumes ${a.emergencyMonths}.`,
      monthlyMinor: per,
      link: "/plan?tab=funds",
    });
  }
  if (debtRatio !== null && debtRatio > 40)
    steps.push({
      id: "debt",
      title: "Bring loan payments down",
      why: `Instalments take ${debtRatio}% of income. Prepaying the costliest loan frees money for everything else.`,
      monthlyMinor: null,
      link: "/accounts",
    });
  if (income > 0n && inputs.termCoverMinor * 10n < termNeed * 9n)
    steps.push({
      id: "term",
      title: "Close the life cover gap",
      why: "If your income stopped, the cover you hold would not carry the family for long.",
      monthlyMinor: null,
      link: "/policies",
    });
  if (expense > 0n && inputs.healthCoverMinor < healthNeed)
    steps.push({
      id: "health",
      title: "Raise health cover",
      why: "A single hospital stay is the most common way a plan is broken.",
      monthlyMinor: null,
      link: "/policies",
    });
  if (inputs.policiesWithoutNominee > 0)
    steps.push({
      id: "nominees",
      title: "Name a nominee on every policy",
      why: `${inputs.policiesWithoutNominee} polic${inputs.policiesWithoutNominee === 1 ? "y has" : "ies have"} none recorded, which slows a claim for your family.`,
      monthlyMinor: null,
      link: "/policies",
    });
  if (!inputs.hasWill)
    steps.push({
      id: "will",
      title: "Write a will and store it",
      why: "It is the simplest way to make sure what you build reaches the people you intend.",
      monthlyMinor: null,
      link: "/documents",
    });
  const rate = income > 0n ? (num(surplus) / num(income)) * 100 : null;
  if (rate !== null && rate < 20 && income > 0n) {
    const want = income / 5n;
    steps.push({
      id: "save",
      title: "Raise saving towards 20% of income",
      why: `You keep ${rate < 0 ? "less than nothing" : `${pct(rate)}%`} of what comes in. 20% is a widely used starting point.`,
      monthlyMinor: want > (surplus > 0n ? surplus : 0n) ? want - (surplus > 0n ? surplus : 0n) : 0n,
      link: "/plan",
    });
  }
  if (surplus > 0n && months > 12)
    steps.push({
      id: "invest",
      title: "Put the monthly surplus to work by the model mix",
      why: `Invested by the ${label} mix, the surplus grows at about ${pct(blended)}% a year in these assumptions.`,
      monthlyMinor: surplus,
      link: "/investments",
    });
  const drift = ASSET_CLASSES.map((c) => ({ c, d: target[c] - current[c] })).sort(
    (x, y) => Math.abs(y.d) - Math.abs(x.d),
  )[0];
  if (poolToday > 0n && drift && Math.abs(drift.d) >= 15)
    steps.push({
      id: "mix",
      title: `Rebalance towards ${drift.d > 0 ? "more" : "less"} ${drift.c}`,
      why: `The ${label} model holds about ${target[drift.c]}% in ${drift.c}; you hold ${current[drift.c]}%.`,
      monthlyMinor: null,
      link: "/investments",
    });
  if (inputs.goalsExtraPerMonthMinor > 0n)
    steps.push({
      id: "goals",
      title: "Catch up the goals that are behind",
      why: "Some pots need more each month than is going in.",
      monthlyMinor: inputs.goalsExtraPerMonthMinor,
      link: "/plan?tab=goals",
    });
  if (months <= 12 && dueGap > 0n)
    steps.push({
      id: "due",
      title: "Cover what falls due in this period",
      why: "Pots and funds due in this span need more than your surplus would provide.",
      monthlyMinor: dueGap / BigInt(months),
      link: "/plan?tab=funds",
    });

  return {
    horizonMonths: months,
    horizonLabel: label,
    today: {
      monthlyIncomeMinor: income,
      monthlyExpenseMinor: expense,
      monthlySurplusMinor: surplus,
      savingsRatePct: rate === null ? null : pct(rate),
      liquidMinor: inputs.liquidMinor,
      emergencyTargetMinor: emergencyTarget,
      emergencyGapMinor: emergencyGap,
      emergencyMonthsHave:
        expense > 0n ? Math.round((num(inputs.liquidMinor) / num(expense)) * 10) / 10 : null,
      liabilitiesMinor: inputs.liabilitiesMinor,
      debtServiceRatioPct: debtRatio,
    },
    allocation,
    blendedReturnPct: pct(blended),
    heldMix,
    atHorizon: {
      nominalMinor: big(nominal),
      realMinor: big(real),
      contributedMinor: big(end.contributed),
      growthMinor: big(Math.max(0, nominal - start - end.contributed)),
    },
    independence: {
      annualExpenseTodayMinor: big(annualExpenseToday),
      numberTodayMinor: big(numberToday),
      numberAtHorizonMinor: big(numberAtHorizon),
      progressPct: numberAtHorizon > 0 ? Math.min(999, pct((nominal / numberAtHorizon) * 100)) : 0,
      yearsAtCurrentPace: yearsAtPace,
      monthlyNeededMinor: neededMinor,
      extraNeededMinor: extraNeeded,
    },
    dueInHorizon: { dueMinor: inputs.goalsDueInHorizonMinor, canSaveMinor: canSave, gapMinor: dueGap },
    projection,
    protection,
    steps,
  };
}

const clampNum = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** Anything stored or sent as assumptions, made safe: unknown or out-of-range values fall back to the defaults. */
export function normaliseAssumptions(raw: unknown): PlanAssumptions {
  const d = DEFAULT_ASSUMPTIONS;
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rr = (r.returns && typeof r.returns === "object" ? r.returns : {}) as Record<string, unknown>;
  const returns = {} as Record<AssetClass, number>;
  for (const c of ASSET_CLASSES) returns[c] = clampNum(rr[c], -5, 30, d.returns[c]);
  const profile = r.riskProfile;
  return {
    inflationPct: clampNum(r.inflationPct, 0, 20, d.inflationPct),
    incomeGrowthPct: clampNum(r.incomeGrowthPct, 0, 25, d.incomeGrowthPct),
    returns,
    withdrawalRatePct: clampNum(r.withdrawalRatePct, 1, 10, d.withdrawalRatePct),
    emergencyMonths: Math.round(clampNum(r.emergencyMonths, 1, 24, d.emergencyMonths)),
    termCoverMultiple: clampNum(r.termCoverMultiple, 0, 30, d.termCoverMultiple),
    healthCoverMonths: Math.round(clampNum(r.healthCoverMonths, 0, 60, d.healthCoverMonths)),
    riskProfile:
      profile === "conservative" || profile === "growth" || profile === "balanced" ? profile : d.riskProfile,
    rangePct: clampNum(r.rangePct, 0.5, 5, d.rangePct),
    taxOnGrowthPct: clampNum(r.taxOnGrowthPct, 0, 40, d.taxOnGrowthPct),
  };
}
