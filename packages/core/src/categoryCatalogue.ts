/**
 * The built-in category tree: roughly three hundred categories down to the level at which a person actually
 * thinks ("Petrol", "Cooking gas", "School bus"), so nobody has to build their own. Written as an indented
 * outline: two spaces per level. A `|` after a name gives search words (what the bank might call it).
 *
 * Top-level names deliberately keep the older flat defaults ("Groceries", "Rent & housing", ...), so existing
 * households adopt the tree beneath what they already have instead of getting duplicates.
 */

export type CatalogueKind = "income" | "expense" | "transfer";

export interface CatalogueNode {
  /** stable id built from the path, e.g. "transport-fuel.fuel.petrol" */
  key: string;
  name: string;
  kind: CatalogueKind;
  parentKey: string | null;
  depth: number;
  color: string;
  icon: string;
  /** extra words that should find this category in search */
  words: string[];
}

const ROOT_COLOURS: Record<string, string> = {
  Salary: "#16a34a",
  "Business income": "#15803d",
  "Interest & dividends": "#0d9488",
  "Rental income": "#0f766e",
  "Gifts received": "#65a30d",
  "Refunds & cashbacks": "#4d7c0f",
  "Government & benefits": "#0e7490",
  "Other income": "#65a30d",
  Groceries: "#ea580c",
  "Food & dining": "#f97316",
  "Rent & housing": "#7c3aed",
  "Utilities & bills": "#2563eb",
  "Transport & fuel": "#0891b2",
  Vehicle: "#0369a1",
  Health: "#dc2626",
  Insurance: "#475569",
  Education: "#9333ea",
  "Children & family": "#d946ef",
  Shopping: "#db2777",
  "Personal care": "#a21caf",
  Entertainment: "#c026d3",
  Travel: "#0284c7",
  Subscriptions: "#0f766e",
  "Gifts & donations": "#e11d48",
  Pets: "#b45309",
  "Loan EMI": "#b45309",
  "Fees & charges": "#78716c",
  Taxes: "#57534e",
  Investments: "#4f46e5",
  "Business expenses": "#334155",
  "Elderly care": "#be123c",
  "Cash withdrawal": "#a16207",
  Miscellaneous: "#6b7280",
  Transfer: "#64748b",
};

const OUTLINE = `
#income
Salary | pay, wages, ctc, payroll
  Base salary
  Bonus & incentives | bonus, incentive, variable pay
  Overtime
  Allowances | hra, da, allowance
  Reimbursements | reimbursement, claim
Business income
  Sales | sale, revenue
  Services & consulting | consulting, professional fees received, freelance
  Commission
  Royalty
Interest & dividends
  Savings account interest | sb interest, interest credit
  Fixed deposit interest | fd interest
  Recurring deposit interest | rd interest
  Bond interest | bond coupon, debenture
  Dividends | dividend, div
  Capital gains | profit on sale, redemption gain
Rental income
  House rent received
  Shop or office rent received
  Parking or land rent received
Gifts received
  Cash gifts | shagun, gift money
  Family support received
Refunds & cashbacks
  Purchase refunds | refund, reversal
  Cashback & rewards | cashback, reward points
  Tax refund | itr refund, income tax refund
  Insurance claim received | claim settlement
Government & benefits
  Pension | pension, ppo
  Scholarship
  Subsidy & DBT | dbt, subsidy, lpg subsidy
Other income

#expense
Groceries | grocery, kirana, supermarket, bigbasket, blinkit, zepto, dmart, reliance fresh
  Vegetables & fruits | sabzi, vegetable, fruit
  Milk & dairy | milk, curd, paneer, amul, mother dairy
  Rice, atta, dal & oil | rice, atta, dal, oil, staples, ration
  Meat, fish & eggs | chicken, mutton, fish, egg
  Bread & bakery items
  Packaged food & snacks
  Beverages | tea, coffee powder, juice, soft drink
  Spices & masalas
  Cleaning & household supplies | detergent, soap, cleaner, toilet
  Quick commerce orders | blinkit, zepto, instamart
Food & dining | restaurant, cafe, swiggy, zomato, eatery
  Restaurants
    Dine-in | dinner, lunch, restaurant bill
    Fine dining
    Family restaurant
  Fast food | mcdonald, kfc, burger, pizza, domino, subway
  Cafes & coffee | starbucks, cafe coffee day, chai, tea
  Food delivery | swiggy, zomato, eatsure, delivery
  Street food & snacks | chaat, vada pav, snack
  Sweets & bakery | mithai, cake, bakery
  Tiffin & mess | tiffin, mess, dabba
  Office canteen & lunch
  Bars, pubs & alcohol | bar, pub, wine, beer, liquor
Rent & housing | rent, society, maintenance, flat
  House rent | rent paid, landlord
  Society maintenance & charges | maintenance, society, sinking fund, association
  Property tax | municipal tax
  Home insurance premium
  Furniture & furnishing
    Furniture | sofa, bed, wardrobe, table
    Appliances | fridge, washing machine, ac, tv, mixer
    Kitchenware & utensils
    Curtains, bedding & decor
  Repairs & renovation
    Plumbing | plumber, tap, pipe
    Electrical work | electrician, wiring
    Painting & polish | painter
    Carpentry | carpenter
    Pest control
    Waterproofing & construction | mason, cement
  Domestic help
    Maid & cleaning | maid, bai, cleaning
    Cook
    Driver
    Nanny & babysitter
    Gardener
    Security guard
Utilities & bills | utility, bill
  Electricity | mseb, bescom, adani electricity, tata power, power bill, light bill
  Water | water bill, jal board, tanker
  Cooking gas | lpg, cylinder, indane, bharat gas, hp gas
  Piped gas | mgl, igl, png
  Internet & broadband | broadband, wifi, airtel xstream, jio fiber, act fibernet
  Mobile phone
    Prepaid recharge | recharge, jio, airtel, vi, bsnl
    Postpaid bill
  DTH & cable | tata play, dish tv, dth
  Landline & other bills
Transport & fuel | transport, travel local
  Fuel
    Petrol | petrol, hp, iocl, bharat petroleum, shell
    Diesel
    CNG
    EV charging
  Public transport
    Metro | metro, dmrc, mmrcl
    Bus | bus, best, ksrtc, msrtc
    Local train | local train, railway pass
  Taxi & ride hailing | uber, ola, rapido, cab
  Auto rickshaw
  Parking | parking
  Tolls & FASTag | fastag, toll
  Courier & delivery
Vehicle
  Vehicle insurance premium
  Servicing & repairs | service, garage, mechanic
  Tyres, battery & accessories
  Registration & road tax | rto, road tax
  Challans & fines | challan, traffic fine
  Washing & cleaning
Health | medical, hospital, doctor
  Doctor consultation | clinic, consultation, opd
  Medicines & pharmacy | pharmacy, medplus, apollo pharmacy, netmeds, 1mg, medicine
  Lab tests & diagnostics | lab, diagnostic, pathology, thyrocare, lal path
  Hospital & surgery | hospital, surgery, admission
  Dental
  Eye care & glasses | optician, spectacles, lenskart
  Therapy & mental health | counsellor, therapist
  Fitness & gym | gym, cult, fitness
  Yoga & wellness
  Supplements & nutrition
  Medical devices & aids
Insurance | premium, policy
  Life insurance | lic, endowment
  Term insurance
  Health insurance | mediclaim, star health, niva
  Vehicle insurance
  Home insurance
  Travel insurance
  Other insurance
Education | school, college, tuition
  School fees
  College & university fees
  Tuition & coaching | coaching, tuition, byju
  Books & stationery
  School uniform & supplies
  Online courses & certifications | udemy, coursera, course
  Exam & application fees
  School bus & transport
  Hostel & accommodation
  Hobby & activity classes | dance class, music class, swimming
Children & family
  Baby products & diapers
  Toys & games
  Daycare & childcare
  Pocket money
  Kids activities & events
Shopping | shopping, mall, amazon, flipkart, myntra, ajio
  Clothing
    Men's clothing
    Women's clothing
    Kids' clothing
    Footwear | shoes, chappal, sandals
    Bags & accessories
  Electronics
    Mobiles & tablets
    Computers & laptops
    Gadgets & accessories
    Appliances (small)
  Jewellery & watches | jewellery, tanishq, gold ornaments
  Gifts | gift
  Books & magazines
  Sports & outdoor
  Home & kitchen goods
  Online marketplace orders | amazon, flipkart, meesho
Personal care
  Salon & haircut | salon, barber, haircut
  Spa & massage
  Cosmetics & skincare | nykaa, makeup
  Grooming & hygiene
Entertainment | fun, leisure
  Movies & shows | pvr, inox, bookmyshow, cinema
  Games & gaming | gaming, steam, playstation
  Events & concerts
  Music & instruments
  Hobbies & crafts
  Amusement parks & outings
Travel | trip, holiday
  Flights | indigo, air india, vistara, flight
  Trains | irctc, train
  Hotels & stays | hotel, oyo, airbnb, makemytrip, resort
  Cabs & local transport on trips
  Food on trips
  Visa, passport & forex fees
  Sightseeing & tours
  Souvenirs & travel shopping
Subscriptions | subscription, recurring
  Video streaming | netflix, prime video, hotstar, zee5, sonyliv
  Music & audio streaming | spotify, gaana, apple music, audible
  Cloud, software & apps | icloud, google one, microsoft 365, adobe
  News & magazines
  AI tools & services | chatgpt, claude
  Memberships & clubs
Gifts & donations
  Gifts for family & friends
  Weddings & celebrations
  Charity & donations | donation, ngo
  Religious offerings & temple | temple, mandir, puja, offering
  Festivals | diwali, eid, christmas, rakhi
Pets
  Pet food
  Vet & medicines
  Grooming & boarding
  Pet supplies
Loan EMI | emi, instalment
  Home loan EMI
  Vehicle loan EMI | car loan, bike loan
  Personal loan EMI
  Education loan EMI
  Credit card EMI
  Loan to friends & family repaid
Fees & charges | charges, fee
  Bank charges | bank charge, sms charge, amc
  Credit card fees & interest | finance charge, annual fee
  Late payment fees
  ATM & cash handling charges
  Forex & remittance fees
  Brokerage & demat charges | brokerage, demat, zerodha, groww
  GST on charges
Taxes | tax
  Income tax | income tax, tds
  Advance tax
  GST payments
  Professional tax
  Property & municipal tax
  Other taxes & duties
Investments | investment, sip
  Mutual funds & SIP | sip, mutual fund, mf
  Stocks & ETFs | shares, equity, stock
  Fixed deposits | fd, fixed deposit
  Recurring deposits | rd
  PPF | ppf
  EPF & VPF | epf, pf, vpf
  NPS | nps, pension scheme
  Gold & silver
    Gold coins & bars
    Digital gold | digital gold, gold etf
    Sovereign gold bonds | sgb
    Silver | silver
    Gold jewellery purchase
  Bonds & debentures
  Real estate purchase
  Crypto
  Emergency fund top-up
  Children's future fund | sukanya, child plan
Business expenses | business, office
  Raw materials & stock
  Salaries & wages
  Business rent & utilities
  Marketing & advertising | ads, google ads, facebook ads
  Software & tools
  Business travel
  Professional fees | ca, lawyer, audit
  Office supplies
  Shipping & logistics
Elderly care
  Parents' monthly support
  Caregiver & nursing
  Medical for parents
  Parents' travel & needs
Cash withdrawal | atm, cash
Miscellaneous
  Lost or stolen
  Fines & penalties
  Unknown & to be sorted

#transfer
Transfer | transfer, self transfer
  Between my accounts | own account
  Credit card bill payment | cc payment, card bill
  Money sent to family | sent to
  Loan given to someone | lent
  Loan repaid to me | repaid
  Wallet top-up | paytm wallet, phonepe wallet
`;

/** Words that point at an icon. First match wins, so more specific entries come first. */
const ICON_RULES: [RegExp, string][] = [
  [/salary|payroll|wage/i, "briefcase"],
  [/bonus|incentive|reward|cashback/i, "gift"],
  [/dividend|interest|capital gain/i, "percent"],
  [/rent(al)? (received|income)|house rent received|rental/i, "building"],
  [/pension/i, "hand-coins"],
  [/refund|reversal/i, "undo-2"],
  [/grocer|supermarket|kirana|vegetable|fruit|staple|rice|atta/i, "shopping-basket"],
  [/milk|dairy|egg/i, "milk"],
  [/meat|fish|chicken/i, "drumstick"],
  [/bak(ery|e)|bread|cake|sweet/i, "cake"],
  [/coffee|cafe|tea\b|chai/i, "coffee"],
  [/bar|pub|alcohol|wine|beer/i, "wine"],
  [/restaurant|dining|dine|food|tiffin|mess|canteen|snack|delivery/i, "utensils"],
  [/furniture|sofa|appliance|kitchenware|curtain|decor/i, "sofa"],
  [/plumb|electrical|paint|carpent|repair|renovat|pest|waterproof/i, "wrench"],
  [/maid|cook|driver|nanny|babysit|gardener|guard|domestic/i, "hand-helping"],
  [/home loan|house rent|rent\b|society|maintenance|property tax|housing/i, "home"],
  [/electric|power|light bill/i, "zap"],
  [/water/i, "droplets"],
  [/gas|lpg|cylinder|png/i, "flame"],
  [/internet|broadband|wifi|fibre|fiber/i, "wifi"],
  [/mobile|phone|recharge|postpaid|prepaid/i, "smartphone"],
  [/dth|cable|tv\b/i, "tv"],
  [/petrol|diesel|cng|fuel/i, "fuel"],
  [/ev charging/i, "plug-zap"],
  [/metro|train|rail/i, "train-front"],
  [/bus\b/i, "bus"],
  [/taxi|cab|uber|ola|ride/i, "car-taxi-front"],
  [/auto rickshaw/i, "car"],
  [/parking/i, "circle-parking"],
  [/toll|fastag/i, "route"],
  [/vehicle|car\b|bike|servicing|tyre|challan|road tax|rto/i, "car"],
  [/doctor|consult|clinic|opd/i, "stethoscope"],
  [/medicine|pharmacy|supplement|nutrition/i, "pill"],
  [/lab|diagnos|pathology|test/i, "test-tube"],
  [/hospital|surgery|medical/i, "hospital"],
  [/dental/i, "smile"],
  [/eye|glasses|optic/i, "glasses"],
  [/therapy|mental|counsel/i, "brain"],
  [/gym|fitness|yoga|wellness/i, "dumbbell"],
  [/health/i, "heart-pulse"],
  [/insurance|premium|policy/i, "shield-check"],
  [
    /school|college|university|tuition|coaching|exam|course|education|hostel|uniform|books? & stationery/i,
    "graduation-cap",
  ],
  [/baby|diaper|toy|daycare|childcare|kids|child/i, "baby"],
  [/pocket money/i, "piggy-bank"],
  [/cloth|apparel|footwear|shoe|bag|accessor/i, "shirt"],
  [/mobile|laptop|gadget|electronic|computer/i, "laptop"],
  [/jewel|watch|gold ornament/i, "gem"],
  [/gift|wedding|celebration|festival/i, "gift"],
  [/book|magazine|news/i, "book-open"],
  [/sport|outdoor/i, "trophy"],
  [/shopping|marketplace|online order|mall/i, "shopping-bag"],
  [/salon|hair|barber|spa|massage|grooming|cosmetic|skincare|personal care/i, "scissors"],
  [/movie|cinema|show|concert|event|entertain|music|game|hobby|amusement|club/i, "clapperboard"],
  [/flight|air/i, "plane"],
  [/hotel|stay|resort/i, "bed-double"],
  [/visa|passport|forex/i, "id-card"],
  [/travel|trip|holiday|sightsee|tour|souvenir/i, "map"],
  [/stream|netflix|subscription|software|cloud|app\b|ai tool|membership/i, "repeat"],
  [/charity|donat|temple|religious|offering/i, "heart-handshake"],
  [/pet|vet\b/i, "paw-print"],
  [/emi|loan/i, "landmark"],
  [/bank charge|fee|charge|late payment|gst on|brokerage|demat|atm &/i, "badge-percent"],
  [/tax|tds|gst/i, "receipt"],
  [/mutual|sip|stock|equity|etf|invest/i, "trending-up"],
  [/fixed deposit|recurring deposit|\bfd\b|\brd\b|ppf|epf|vpf|nps|bond/i, "vault"],
  [/silver|gold|sgb/i, "coins"],
  [/real estate|land|plot/i, "building-2"],
  [/crypto|bitcoin/i, "bitcoin"],
  [/emergency|future fund|sukanya/i, "life-buoy"],
  [/raw material|stock\b|inventory/i, "package"],
  [/marketing|advertis|ads\b/i, "megaphone"],
  [/professional fee|\bca\b|lawyer|audit/i, "scale"],
  [/office|supplies/i, "briefcase-business"],
  [/shipping|logistic|courier/i, "truck"],
  [/elder|parents|caregiver|nursing/i, "heart-handshake"],
  [/cash|atm|withdraw/i, "banknote"],
  [/transfer|wallet|own account|credit card bill/i, "arrow-left-right"],
  [/lost|stolen|fine|penalt|unknown|miscellaneous/i, "circle-help"],
  [/income|received|sales|services|commission|royalty/i, "badge-indian-rupee"],
];

/** The icon for a category name, chosen from what it means. Names are lucide icon names. */
export function iconFor(name: string, kind: CatalogueKind = "expense"): string {
  for (const [re, icon] of ICON_RULES) if (re.test(name)) return icon;
  return kind === "income" ? "badge-indian-rupee" : kind === "transfer" ? "arrow-left-right" : "tag";
}

/** Every icon name the catalogue can produce, so the interface knows which ones to draw. */
export const CATEGORY_ICON_NAMES: string[] = [
  ...new Set([
    ...ICON_RULES.map(([, i]) => i),
    "tag",
    "badge-indian-rupee",
    "arrow-left-right",
    "utensils",
    "home",
  ]),
].sort();

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parse(): CatalogueNode[] {
  const out: CatalogueNode[] = [];
  let kind: CatalogueKind = "expense";
  const stack: { key: string; depth: number }[] = [];
  const rootColour = (n: string) => ROOT_COLOURS[n] ?? "#64748b";
  let colour = "#64748b";
  for (const rawLine of OUTLINE.split("\n")) {
    if (rawLine.trim() === "") continue;
    const section = /^#(income|expense|transfer)$/.exec(rawLine.trim());
    if (section) {
      kind = section[1] as CatalogueKind;
      stack.length = 0;
      continue;
    }
    const indent = rawLine.length - rawLine.trimStart().length;
    const depth = indent / 2;
    const [namePart, wordsPart] = rawLine.trim().split("|");
    const name = (namePart ?? "").trim();
    const words = (wordsPart ?? "")
      .split(",")
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean);
    while (stack.length > 0 && (stack[stack.length - 1] as { depth: number }).depth >= depth) stack.pop();
    const parent = stack[stack.length - 1];
    if (depth === 0) colour = rootColour(name);
    const key = parent ? `${parent.key}.${slug(name)}` : slug(name);
    out.push({
      key,
      name,
      kind,
      parentKey: parent?.key ?? null,
      depth,
      color: colour,
      icon: iconFor(name, kind),
      words,
    });
    stack.push({ key, depth });
  }
  return out;
}

export const CATEGORY_CATALOGUE: CatalogueNode[] = parse();

/** Keyword -> catalogue key, built once, for suggesting a category from a payee or narration. */
const KEYWORDS: { words: string[]; node: CatalogueNode }[] = CATEGORY_CATALOGUE.filter(
  (n) => n.words.length > 0,
).map((node) => ({ words: node.words, node }));

/** Best catalogue matches for free text (a payee, a narration): deepest, most specific words first. */
export function suggestFromText(text: string, limit = 3): CatalogueNode[] {
  const hay = ` ${text.toLowerCase().replace(/[^a-z0-9& ]+/g, " ")} `;
  const scored: { node: CatalogueNode; score: number }[] = [];
  for (const { words, node } of KEYWORDS) {
    let best = 0;
    for (const w of words) {
      if (w.length < 3) continue;
      if (hay.includes(` ${w} `) || (w.length >= 5 && hay.includes(w)))
        best = Math.max(best, w.length + node.depth * 10);
    }
    if (best > 0) scored.push({ node, score: best });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.node);
}

/**
 * Nodes that moved or merged when the tree was tidied: their old stable key, and the key that now means the same
 * thing. A household that already has the old one is adopted onto the new node, never given a second copy; its own
 * category is left where it is (the merge tool in Categories moves things if the person wants).
 */
export const RETIRED_KEYS: Readonly<Record<string, string>> = {
  "rent-and-housing.home-loan-emi": "loan-emi.home-loan-emi",
  "vehicle.vehicle-loan-emi": "loan-emi.vehicle-loan-emi",
  "children-and-family.kids-clothing": "shopping.clothing.kids-clothing",
  "entertainment.clubs-and-memberships": "subscriptions.memberships-and-clubs",
};

/** Old keys that now mean this catalogue key. */
export function catalogueKeyAliases(key: string): string[] {
  return Object.entries(RETIRED_KEYS)
    .filter(([, now]) => now === key)
    .map(([old]) => old);
}
