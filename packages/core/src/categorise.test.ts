/**
 * A labelled corpus for the categoriser. IMPORTANT: it is SYNTHETIC and therefore OPTIMISTIC. The narrations are
 * rendered from real brand spellings through templates modelled on how banks write UPI, card and mandate lines, by
 * the same person who wrote the dictionary. It proves the pipeline does what it was designed to do on these
 * shapes; it does not measure accuracy on real statements, and no number here should be quoted as one. Real,
 * anonymised statements from the family's banks are what would measure that.
 */
import { describe, expect, it } from "vitest";
import { categoriseNarration, merchantKeyVariants, sameMerchant } from "./categorise.js";

type Style = (d: string, i: number) => string;
const ref12 = (i: number) => String(412300000000 + i * 104729).slice(0, 12);
const handle = (d: string) =>
  d
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 12);
const BANKS = ["ybl", "okhdfcbank", "icici", "paytm", "axl", "okaxis"];
const CODES = ["YESB", "HDFC", "ICIC", "UTIB", "SBIN", "KKBK"];
const CITIES = ["BANGALORE", "MUMBAI", "PUNE", "DELHI", "CHENNAI", "HYDERABAD"];
const pick = <T>(a: T[], i: number) => a[i % a.length] as T;

const upiHdfc: Style = (d, i) => `UPI-${d}-${handle(d)}@${pick(BANKS, i)}-${ref12(i)}-UPI`;
const upiSlash: Style = (d, i) =>
  `UPI/DR/${ref12(i)}/${d}/${pick(CODES, i)}/${handle(d)}@${pick(BANKS, i)}/Payment`;
const upiSbi: Style = (d, i) =>
  `TO TRANSFER-UPI/DR/${ref12(i)}/${d}/${pick(CODES, i)}/${handle(d)}@${pick(BANKS, i)}/-`;
const upiAxis: Style = (d, i) => `UPI/P2M/${ref12(i)}/${d}/Payment from PhonePe`;
const pos: Style = (d, i) => `POS 4375${51 + (i % 40)}XXXXXX${1000 + i} ${d} ${pick(CITIES, i)}`;
const card: Style = (d, i) => `${d} ${pick(CITIES, i)} IN`;
const bbps: Style = (d, i) => `BIL/BPAY/${ref12(i)}/${d}`;
const billpay: Style = (d, i) => `BILLPAY-${d}-${ref12(i)}`;
const nach: Style = (d, i) => `NACH-DR-${d}-${ref12(i)}`;
const ach: Style = (d, i) => `ACH D- ${d}-${ref12(i).slice(0, 10)}`;
const neft: Style = (d, i) => `NEFT-${pick(CODES, i)}N${ref12(i).slice(0, 8)}-${d}-PAYMENT`;

const SHOP = [upiHdfc, upiSlash, upiSbi, upiAxis, pos, card];
const BILL = [bbps, billpay, upiHdfc, upiSlash];
const AUTO = [nach, ach, upiHdfc, neft];

// [as the bank prints it, expected category, how it is usually paid]
const BRANDS: [string, string, "SHOP" | "BILL" | "AUTO"][] = [
  ["SWIGGY", "Food delivery", "SHOP"],
  ["BUNDL TECHNOLOGIES PVT LTD", "Food delivery", "SHOP"],
  ["ZOMATO", "Food delivery", "SHOP"],
  ["ZOMATO LTD", "Food delivery", "SHOP"],
  ["ETERNAL LIMITED", "Food delivery", "SHOP"],
  ["EATSURE", "Food delivery", "SHOP"],
  ["MCDONALDS", "Fast food", "SHOP"],
  ["KFC", "Fast food", "SHOP"],
  ["DOMINOS PIZZA", "Fast food", "SHOP"],
  ["JUBILANT FOODWORKS LTD", "Fast food", "SHOP"],
  ["BURGER KING", "Fast food", "SHOP"],
  ["SUBWAY", "Fast food", "SHOP"],
  ["PIZZA HUT", "Fast food", "SHOP"],
  ["HALDIRAMS", "Fast food", "SHOP"],
  ["WOW MOMO", "Fast food", "SHOP"],
  ["BARBEQUE NATION", "Fast food", "SHOP"],
  ["STARBUCKS", "Cafes & coffee", "SHOP"],
  ["CAFE COFFEE DAY", "Cafes & coffee", "SHOP"],
  ["BLUE TOKAI COFFEE", "Cafes & coffee", "SHOP"],
  ["CHAAYOS", "Cafes & coffee", "SHOP"],
  ["THIRD WAVE COFFEE", "Cafes & coffee", "SHOP"],
  ["BIGBASKET", "Groceries", "SHOP"],
  ["INNOVATIVE RETAIL CONCEPTS PVT LTD", "Groceries", "SHOP"],
  ["DMART", "Groceries", "SHOP"],
  ["AVENUE SUPERMARTS LTD", "Groceries", "SHOP"],
  ["RELIANCE FRESH", "Groceries", "SHOP"],
  ["MORE RETAIL", "Groceries", "SHOP"],
  ["SPENCERS RETAIL", "Groceries", "SHOP"],
  ["STAR BAZAAR", "Groceries", "SHOP"],
  ["NATURES BASKET", "Groceries", "SHOP"],
  ["COUNTRY DELIGHT", "Groceries", "SHOP"],
  ["KUMAR GENERAL STORE", "Groceries", "SHOP"],
  ["SHARMA KIRANA", "Groceries", "SHOP"],
  ["BLINKIT", "Quick commerce orders", "SHOP"],
  ["BLINK COMMERCE PVT LTD", "Quick commerce orders", "SHOP"],
  ["ZEPTO", "Quick commerce orders", "SHOP"],
  ["SWIGGY INSTAMART", "Quick commerce orders", "SHOP"],
  ["BB NOW", "Quick commerce orders", "SHOP"],
  ["DUNZO", "Quick commerce orders", "SHOP"],
  ["AMUL", "Milk & dairy", "SHOP"],
  ["MOTHER DAIRY", "Milk & dairy", "SHOP"],
  ["NANDINI", "Milk & dairy", "SHOP"],
  ["LICIOUS", "Meat, fish & eggs", "SHOP"],
  ["FRESHTOHOME", "Meat, fish & eggs", "SHOP"],
  ["INDIAN OIL", "Petrol", "SHOP"],
  ["IOCL", "Petrol", "SHOP"],
  ["BHARAT PETROLEUM", "Petrol", "SHOP"],
  ["HINDUSTAN PETROLEUM", "Petrol", "SHOP"],
  ["SHELL INDIA", "Petrol", "SHOP"],
  ["NAYARA ENERGY", "Petrol", "SHOP"],
  ["SHREE PETROL PUMP", "Petrol", "SHOP"],
  ["BESCOM", "Electricity", "BILL"],
  ["MSEDCL", "Electricity", "BILL"],
  ["TATA POWER", "Electricity", "BILL"],
  ["BSES RAJDHANI", "Electricity", "BILL"],
  ["ADANI ELECTRICITY", "Electricity", "BILL"],
  ["TORRENT POWER", "Electricity", "BILL"],
  ["KSEB", "Electricity", "BILL"],
  ["TANGEDCO", "Electricity", "BILL"],
  ["UPPCL", "Electricity", "BILL"],
  ["MAHAVITARAN", "Electricity", "BILL"],
  ["ELECTRICITY BILL", "Electricity", "BILL"],
  ["INDANE", "Cooking gas", "BILL"],
  ["HP GAS", "Cooking gas", "BILL"],
  ["BHARAT GAS", "Cooking gas", "BILL"],
  ["MAHANAGAR GAS", "Piped gas", "BILL"],
  ["INDRAPRASTHA GAS", "Piped gas", "BILL"],
  ["ADANI TOTAL GAS", "Piped gas", "BILL"],
  ["BANGALORE WATER SUPPLY", "Water", "BILL"],
  ["DELHI JAL BOARD", "Water", "BILL"],
  ["ACT FIBERNET", "Internet & broadband", "BILL"],
  ["AIRTEL XSTREAM", "Internet & broadband", "BILL"],
  ["JIOFIBER", "Internet & broadband", "BILL"],
  ["HATHWAY", "Internet & broadband", "BILL"],
  ["TATA PLAY", "DTH & cable", "BILL"],
  ["DISH TV", "DTH & cable", "BILL"],
  ["SUN DIRECT", "DTH & cable", "BILL"],
  ["JIO RECHARGE", "Prepaid recharge", "BILL"],
  ["AIRTEL", "Prepaid recharge", "BILL"],
  ["VODAFONE IDEA", "Prepaid recharge", "BILL"],
  ["BSNL", "Prepaid recharge", "BILL"],
  ["RELIANCE JIO INFOCOMM LTD", "Prepaid recharge", "BILL"],
  ["BHARTI AIRTEL LTD", "Prepaid recharge", "BILL"],
  ["AIRTEL POSTPAID", "Postpaid bill", "BILL"],
  ["UBER INDIA", "Taxi & ride hailing", "SHOP"],
  ["OLA CABS", "Taxi & ride hailing", "SHOP"],
  ["ANI TECHNOLOGIES PVT LTD", "Taxi & ride hailing", "SHOP"],
  ["RAPIDO", "Taxi & ride hailing", "SHOP"],
  ["DMRC", "Metro", "SHOP"],
  ["NAMMA METRO", "Metro", "SHOP"],
  ["REDBUS", "Bus", "SHOP"],
  ["KSRTC", "Bus", "SHOP"],
  ["FASTAG", "Tolls & FASTag", "SHOP"],
  ["NHAI", "Tolls & FASTag", "SHOP"],
  ["IRCTC", "Trains", "SHOP"],
  ["INDIGO", "Flights", "SHOP"],
  ["INTERGLOBE AVIATION LTD", "Flights", "SHOP"],
  ["AIR INDIA", "Flights", "SHOP"],
  ["MAKEMYTRIP", "Travel", "SHOP"],
  ["CLEARTRIP", "Travel", "SHOP"],
  ["OYO", "Hotels & stays", "SHOP"],
  ["BOOKING COM", "Hotels & stays", "SHOP"],
  ["TAJ HOTELS", "Hotels & stays", "SHOP"],
  ["AMAZON", "Online marketplace orders", "SHOP"],
  ["AMAZON SELLER SERVICES", "Online marketplace orders", "SHOP"],
  ["FLIPKART", "Online marketplace orders", "SHOP"],
  ["MEESHO", "Online marketplace orders", "SHOP"],
  ["MYNTRA", "Clothing", "SHOP"],
  ["AJIO", "Clothing", "SHOP"],
  ["ZARA", "Clothing", "SHOP"],
  ["WESTSIDE", "Clothing", "SHOP"],
  ["PANTALOONS", "Clothing", "SHOP"],
  ["NYKAA", "Cosmetics & skincare", "SHOP"],
  ["FSN E-COMMERCE VENTURES", "Cosmetics & skincare", "SHOP"],
  ["TANISHQ", "Jewellery & watches", "SHOP"],
  ["CROMA", "Gadgets & accessories", "SHOP"],
  ["RELIANCE DIGITAL", "Gadgets & accessories", "SHOP"],
  ["BATA", "Footwear", "SHOP"],
  ["IKEA", "Home & kitchen goods", "SHOP"],
  ["FIRSTCRY", "Baby products & diapers", "SHOP"],
  ["LENSKART", "Eye care & glasses", "SHOP"],
  ["APOLLO PHARMACY", "Medicines & pharmacy", "SHOP"],
  ["MEDPLUS", "Medicines & pharmacy", "SHOP"],
  ["NETMEDS", "Medicines & pharmacy", "SHOP"],
  ["PHARMEASY", "Medicines & pharmacy", "SHOP"],
  ["TATA 1MG", "Medicines & pharmacy", "SHOP"],
  ["SAI MEDICALS", "Medicines & pharmacy", "SHOP"],
  ["THYROCARE", "Lab tests & diagnostics", "SHOP"],
  ["DR LAL PATH LABS", "Lab tests & diagnostics", "SHOP"],
  ["METROPOLIS", "Lab tests & diagnostics", "SHOP"],
  ["APOLLO HOSPITALS", "Hospital & surgery", "SHOP"],
  ["FORTIS", "Hospital & surgery", "SHOP"],
  ["MAX HEALTHCARE", "Hospital & surgery", "SHOP"],
  ["PRACTO", "Doctor consultation", "SHOP"],
  ["CULT FIT", "Fitness & gym", "SHOP"],
  ["BOOKMYSHOW", "Movies & shows", "SHOP"],
  ["BIGTREE ENTERTAINMENT PVT LTD", "Movies & shows", "SHOP"],
  ["PVR INOX", "Movies & shows", "SHOP"],
  ["DREAM11", "Games & gaming", "SHOP"],
  ["NETFLIX", "Video streaming", "SHOP"],
  ["AMAZON PRIME", "Video streaming", "SHOP"],
  ["HOTSTAR", "Video streaming", "SHOP"],
  ["ZEE5", "Video streaming", "SHOP"],
  ["SONYLIV", "Video streaming", "SHOP"],
  ["SPOTIFY", "Music & audio streaming", "SHOP"],
  ["JIOSAAVN", "Music & audio streaming", "SHOP"],
  ["APPLE COM BILL", "Cloud, software & apps", "SHOP"],
  ["GOOGLE PLAY", "Cloud, software & apps", "SHOP"],
  ["MICROSOFT 365", "Cloud, software & apps", "SHOP"],
  ["OPENAI", "AI tools & services", "SHOP"],
  ["CHATGPT", "AI tools & services", "SHOP"],
  ["THE HINDU", "News & magazines", "SHOP"],
  ["BYJUS", "Tuition & coaching", "SHOP"],
  ["UNACADEMY", "Tuition & coaching", "SHOP"],
  ["PHYSICS WALLAH", "Tuition & coaching", "SHOP"],
  ["UDEMY", "Online courses & certifications", "SHOP"],
  ["COURSERA", "Online courses & certifications", "SHOP"],
  ["UPGRAD", "Online courses & certifications", "SHOP"],
  ["LIC OF INDIA", "Life insurance", "AUTO"],
  ["HDFC LIFE", "Life insurance", "AUTO"],
  ["SBI LIFE", "Life insurance", "AUTO"],
  ["ICICI PRUDENTIAL LIFE", "Life insurance", "AUTO"],
  ["MAX LIFE", "Life insurance", "AUTO"],
  ["STAR HEALTH", "Health insurance", "AUTO"],
  ["NIVA BUPA", "Health insurance", "AUTO"],
  ["CARE HEALTH", "Health insurance", "AUTO"],
  ["HDFC ERGO", "Health insurance", "AUTO"],
  ["ACKO", "Vehicle insurance", "AUTO"],
  ["DIGIT INSURANCE", "Vehicle insurance", "AUTO"],
  ["POLICYBAZAAR", "Other insurance", "AUTO"],
  ["BAJAJ FINANCE", "Personal loan EMI", "AUTO"],
  ["TATA CAPITAL", "Personal loan EMI", "AUTO"],
  ["HDB FINANCIAL SERVICES", "Personal loan EMI", "AUTO"],
  ["LIC HOUSING FINANCE", "Home loan EMI", "AUTO"],
  ["PNB HOUSING", "Home loan EMI", "AUTO"],
  ["MAHINDRA FINANCE", "Vehicle loan EMI", "AUTO"],
  ["CHOLAMANDALAM", "Vehicle loan EMI", "AUTO"],
  ["AVANSE", "Education loan EMI", "AUTO"],
  ["ZERODHA BROKING LTD", "Stocks & ETFs", "AUTO"],
  ["UPSTOX", "Stocks & ETFs", "AUTO"],
  ["ANGEL ONE", "Stocks & ETFs", "AUTO"],
  ["GROWW", "Mutual funds & SIP", "AUTO"],
  ["HDFC MUTUAL FUND", "Mutual funds & SIP", "AUTO"],
  ["SBI MUTUAL FUND", "Mutual funds & SIP", "AUTO"],
  ["NIPPON INDIA MUTUAL FUND", "Mutual funds & SIP", "AUTO"],
  ["PARAG PARIKH", "Mutual funds & SIP", "AUTO"],
  ["KUVERA", "Mutual funds & SIP", "AUTO"],
  ["COINDCX", "Crypto", "AUTO"],
  ["WAZIRX", "Crypto", "AUTO"],
  ["SAFEGOLD", "Digital gold", "AUTO"],
  ["NPS TRUST", "NPS", "AUTO"],
  ["PUBLIC PROVIDENT FUND", "PPF", "AUTO"],
  ["INCOME TAX DEPT", "Income tax", "AUTO"],
  ["ADVANCE TAX", "Advance tax", "AUTO"],
  ["GST PAYMENT", "GST payments", "AUTO"],
  ["PROFESSIONAL TAX", "Professional tax", "AUTO"],
  ["BBMP PROPERTY TAX", "Property & municipal tax", "AUTO"],
  ["GIVEINDIA", "Charity & donations", "SHOP"],
  ["TIRUMALA TIRUPATI DEVASTHANAMS", "Religious offerings & temple", "SHOP"],
  ["ISKCON", "Religious offerings & temple", "SHOP"],
  ["CRED CLUB", "Credit card bill payment", "SHOP"],
  ["SBI CARDS AND PAYMENT SERVICES", "Credit card bill payment", "AUTO"],
  ["AMERICAN EXPRESS", "Credit card bill payment", "AUTO"],
  ["PAYTM WALLET", "Wallet top-up", "SHOP"],
  ["MOBIKWIK", "Wallet top-up", "SHOP"],
];

interface Line {
  text: string;
  amount: bigint;
  expect: string | null;
}

const lines: Line[] = [];
BRANDS.forEach(([d, expect, how], bi) => {
  const styles = how === "SHOP" ? SHOP : how === "BILL" ? BILL : AUTO;
  for (let k = 0; k < 4; k++) {
    const style = pick(styles, bi + k * (how === "SHOP" ? 2 : 1));
    lines.push({
      text: style(d, bi * 4 + k),
      amount: -BigInt(((bi * 37 + k * 11) % 90) + 10) * 100n,
      expect,
    });
  }
});

// hand-written lines: money in, fees, rails with no payee, and words alone
const HAND: [string, number, string | null][] = [
  ["ATM-CASH WDL-PUNE", -500000, "Cash withdrawal"],
  ["NFS/CASH WDL/123456/MG ROAD BANGALORE", -1000000, "Cash withdrawal"],
  ["ATM WDL/ATW-123456-VASHI", -200000, "Cash withdrawal"],
  ["ATM CHARGES", -2360, "ATM & cash handling charges"],
  ["SMS CHARGES", -1500, "Bank charges"],
  ["SMS ALERT CHARGES Q1", -1770, "Bank charges"],
  ["DEBIT CARD ANNUAL FEE", -17700, "Bank charges"],
  ["AMC CHARGES", -29500, "Bank charges"],
  ["MIN BAL CHARGES", -35400, "Bank charges"],
  ["GST @18%", -270, "GST on charges"],
  ["IGST-VPS123456", -270, "GST on charges"],
  ["CGST", -135, "GST on charges"],
  ["LATE PAYMENT FEE", -50000, "Late payment fees"],
  ["FINANCE CHARGES", -120000, "Credit card fees & interest"],
  ["CREDIT CARD PAYMENT 437551XXXXXX1234", -1500000, "Credit card bill payment"],
  ["BBPS PAYMENT RECEIVED", 1500000, "Credit card bill payment"],
  ["PAYMENT RECEIVED - THANK YOU", 2500000, "Credit card bill payment"],
  ["AUTO SWEEP TO FD", -5000000, "Between my accounts"],
  ["TRANSFER TO SELF", -1000000, "Between my accounts"],
  ["NEFT-HDFCN52026123-ACME PAYROLL-SALARY", 8500000, "Salary"],
  ["NEFT CR-YESB0000123-INFOSYS LTD-SALARY", 12000000, "Salary"],
  ["ACH C- ACME LTD-SALARY", 8500000, "Salary"],
  ["SALARY FOR MAR 2026", 7500000, "Salary"],
  ["SAL CREDIT", 6500000, "Salary"],
  ["INT.PD:01-01-2026 TO 31-03-2026", 184200, "Savings account interest"],
  ["INTEREST CREDIT", 91000, "Savings account interest"],
  ["CREDIT INTEREST", 45000, "Savings account interest"],
  ["SB INT PD", 78000, "Savings account interest"],
  ["FD INTEREST", 1250000, "Fixed deposit interest"],
  ["ACH C- RELIANCE INDUSTRIES-DIVIDEND", 120000, "Dividends"],
  ["DIVIDEND ICICI BANK LTD", 60000, "Dividends"],
  ["REFUND AMAZON", 129900, "Purchase refunds"],
  ["UPI-ZOMATO-zomato@ybl-412300000001-REFUND", 45000, "Purchase refunds"],
  ["POS REFUND MYNTRA BANGALORE", 249900, "Purchase refunds"],
  ["CASHBACK CREDIT", 5000, "Cashback & rewards"],
  ["INCOME TAX REFUND", 3200000, "Tax refund"],
  ["PENSION CREDIT", 2500000, "Pension"],
  ["CLAIM SETTLEMENT STAR HEALTH", 4500000, "Insurance claim received"],
  ["LPG SUBSIDY PAHAL", 15000, "Subsidy & DBT"],
  ["UPI-LANDLORD SHARMA-sharma@ybl-412300000002-HOUSE RENT MARCH", -2500000, "House rent"],
  ["UPI-RAHUL SHARMA-rahul@okhdfc-412300000003-RENT", -1800000, "House rent"],
  ["NEFT-SBIN123456789-MR GUPTA-RENT FOR APRIL", -2200000, "House rent"],
  ["UPI-RAHUL SHARMA-rahul@okhdfc-412300000004-RENT", 1800000, "House rent received"],
  ["NEFT-ref-GREEN VALLEY APARTMENT SOCIETY-MAINTENANCE", -350000, "Society maintenance & charges"],
  ["UPI/P2A/412300000005/MOM/Payment", -500000, "Parents' monthly support"],
  ["MOB RECHARGE JIO", -29900, "Prepaid recharge"],
  ["MOBILE RECHARGE AIRTEL", -34900, "Prepaid recharge"],
  ["EMI 12345678 LOAN", -1250000, "Loan EMI"],
  ["LOAN EMI DEBIT", -980000, "Loan EMI"],
  ["SIP DEBIT BSE STAR MF", -500000, "Mutual funds & SIP"],
  ["BSESTARMF SIP", -1000000, "Mutual funds & SIP"],
  ["PPF DEPOSIT", -1250000, "PPF"],
  ["TDS PAYMENT", -150000, "Income tax"],
  ["BOOKMYSHOW", -80000, "Movies & shows"],
  ["SCHOOL FEE TERM 2", -4500000, "School fees"],
  ["TUITION FEE APRIL", -300000, "Tuition & coaching"],
  ["PARKING FEE", -5000, "Parking"],
  ["CHALLAN TRAFFIC POLICE", -50000, "Challans & fines"],
  ["COURIER DTDC", -8000, "Courier & delivery"],
  ["BROADBAND BILL", -79900, "Internet & broadband"],
  ["WATER BILL", -45000, "Water"],
  ["PHARMACY", -62000, "Medicines & pharmacy"],
  ["RESTAURANT", -145000, "Restaurants"],
  ["SALON", -60000, "Salon & haircut"],
  ["HOSPITAL", -1500000, "Hospital & surgery"],
  ["INSURANCE PREMIUM", -1200000, "Other insurance"],
];
for (const [text, amount, expect] of HAND) lines.push({ text, amount: BigInt(amount), expect });

// people and unknown shops: the right answer is no answer
const UNSURE: [string, number][] = [
  ["UPI-RAHUL SHARMA-rahul@okhdfc-412300000010-UPI", -150000],
  ["UPI/DR/412300000011/PRIYA PATEL/HDFC/priya@ybl/Payment", -80000],
  ["IMPS-412300000012-AMIT VERMA-SBIN", -500000],
  ["NEFT-SBIN123456789-SUNITA DEVI-", -2000000],
  ["UPI-SURESH KUMAR-9876543210@ybl-412300000013-UPI", -30000],
  ["TO TRANSFER-UPI/DR/412300000014/ANITA RAO/SBIN/anita@oksbi/-", -120000],
  ["UPI-MOHAMMED RAFIQ-rafiq@paytm-412300000015-UPI", -45000],
  ["IMPS/P2A/412300000016/DEEPAK JOSHI/HDFC", -700000],
  ["UPI/P2A/412300000017/NEHA GUPTA/Payment from PhonePe", 250000],
  ["Payment from Ph", 100000],
  ["UPI-RAJESH KUMAR-rajesh@ybl-412300000018-UPI", 500000],
  ["UPI-SHREE GANESH ENTERPRISES-paytmqr123@paytm-412300000019-UPI", -66000],
  ["UPI-SRI LAKSHMI TRADERS-412300000020@ybl-UPI", -92000],
  ["POS 437551XXXXXX1234 KUMAR AND SONS PUNE", -127000],
  ["UPI-NEW AGE VENTURES-newage@axl-412300000021-UPI", -51000],
  ["UPI-RAZORPAY-razorpay@icici-412300000022-UPI", -99900],
  ["UPI-BILLDESK-billdesk@hdfcbank-412300000023-UPI", -45500],
  ["UPI-PAYU-payu@icici-412300000024-UPI", -12000],
  ["UPI-CASHFREE-cashfree@yesbank-412300000025-UPI", -23000],
  ["UPI-BHARATPE-bharatpe@yesbank-412300000026-UPI", -34000],
  ["UPI-PHONEPE-phonepe@ybl-412300000027-UPI", -15000],
  ["UPI-9876543210@ybl-412300000028-UPI", -20000],
  ["CHQ DEP 123456", 500000],
  ["CASH DEPOSIT", 1000000],
  ["INWARD CLG 123456", 300000],
];
for (const [text, amount] of UNSURE) lines.push({ text, amount: BigInt(amount), expect: null });

/** Narration shapes this reader does not handle. Kept here so nobody mistakes the numbers for coverage of everything. */
const NOT_HANDLED = [
  "Truncated narrations: banks cut lines at 30 to 40 characters, so a name can be half a word.",
  "Narrations in Hindi or other scripts, and mixed-script text.",
  "Statements with the payee only in a separate 'Particulars' or 'Beneficiary' column the importer has not joined.",
  "Card lines that print only a merchant location or MCC code instead of a name.",
  "A person whose name is also a brand (a friend called Amul or Reliance).",
  "Cheque payments (CHQ 123456) and cash deposits: the line says nothing about purpose.",
  "Local shops with no web presence: they fall to the keyword tier or stay blank, by design.",
  "Brand names that changed recently or are spelled in a way the dictionary does not list.",
];

function run() {
  const rows = lines.map((l) => ({ ...l, got: categoriseNarration(l.text, l.amount) }));
  const expected = rows.filter((r) => r.expect !== null);
  const categorised = rows.filter((r) => r.got.categoryName !== null);
  const correct = categorised.filter((r) => r.got.categoryName === r.expect);
  const covered = expected.filter((r) => r.got.categoryName !== null);
  const falsePositives = rows.filter((r) => r.expect === null && r.got.categoryName !== null);
  return { rows, expected, categorised, correct, covered, falsePositives };
}

describe("the categorisation pipeline on a synthetic corpus", () => {
  const r = run();

  it("has at least 400 labelled lines", () => {
    expect(lines.length).toBeGreaterThanOrEqual(400);
  });

  it("is right at least 90% of the time it answers, and answers at least 85% of the common lines", () => {
    const accuracy = r.correct.length / r.categorised.length;
    const coverage = r.covered.length / r.expected.length;
    const wrong = r.categorised.filter((x) => x.got.categoryName !== x.expect);
    const missed = r.expected.filter((x) => x.got.categoryName === null);
    console.log(
      `CORPUS ${lines.length} lines | answered ${r.categorised.length} | correct ${r.correct.length} | accuracy ${(accuracy * 100).toFixed(1)}% | coverage ${(coverage * 100).toFixed(1)}% (${r.covered.length}/${r.expected.length}) | wrong answers on people/unknown ${r.falsePositives.length}/${lines.length - r.expected.length}`,
    );
    if (wrong.length)
      console.log(
        `WRONG (${wrong.length}):\n${wrong
          .slice(0, 40)
          .map((x) => `  ${x.text}  =>  ${x.got.categoryName}  (wanted ${x.expect})`)
          .join("\n")}`,
      );
    if (missed.length)
      console.log(
        `MISSED (${missed.length}):\n${missed
          .slice(0, 40)
          .map((x) => `  ${x.text}  (wanted ${x.expect})`)
          .join("\n")}`,
      );
    expect(accuracy).toBeGreaterThanOrEqual(0.9);
    expect(coverage).toBeGreaterThanOrEqual(0.85);
  });

  it("never files people or unknown shops under a category", () => {
    expect(r.falsePositives.map((x) => `${x.text} => ${x.got.categoryName}`)).toEqual([]);
  });

  it("never gives an income category to money going out, or an expense category to money coming in", () => {
    const bad = r.rows.filter((x) => {
      if (!x.got.categoryName) return false;
      const income = x.amount > 0n;
      const name = x.got.categoryName;
      const INCOME = new Set([
        "Salary",
        "Savings account interest",
        "Fixed deposit interest",
        "Dividends",
        "Purchase refunds",
        "Cashback & rewards",
        "Tax refund",
        "Pension",
        "Insurance claim received",
        "Subsidy & DBT",
        "House rent received",
      ]);
      return income ? !INCOME.has(name) && !/payment|transfer|accounts|top-up/i.test(name) : INCOME.has(name);
    });
    expect(bad.map((x) => `${x.text} (${x.amount}) => ${x.got.categoryName}`)).toEqual([]);
  });
});

// Written from how real statements look, NOT from the dictionary: spelling variants, truncation, gateways, a person
// named after a brand. Some are expected to fail; they are here so the numbers are not flattering.
const HARD: [string, number, string | null][] = [
  ["UPI-SWIGGY LIMITED-swiggy.payu@hdfcbank-412300000101-UPI", -45000, "Food delivery"],
  ["UPI-DOMINOS-dominos.pizza@icici-412300000102-UPI", -62000, "Fast food"],
  ["UPI-MC DONALDS-mcdonalds@ybl-412300000103-UPI", -38000, "Fast food"],
  ["UPI-BIG BASKET-bigbasket@icici-412300000104-UPI", -210000, "Groceries"],
  ["UPI-AMAZON PAY GROCERY-amazon@apl-412300000105-UPI", -88000, "Online marketplace orders"],
  ["UPI-GOOGLE INDIA DIGITAL SERVICES-gpay@okaxis-412300000106-UPI", -13000, "Cloud, software & apps"],
  ["UPI-PAYTM-paytm.s1@paytm-412300000107-UPI", -50000, null],
  ["UPI-APOLLO 24 7-apollo247@ybl-412300000108-UPI", -75000, null],
  ["UPI-IRCTC WEB PAYMENT-irctc@sbi-412300000109-UPI", -125000, "Trains"],
  ["UPI-UBER INDIA SYSTEMS PVT-uber@axl-412300000110-UPI", -31000, "Taxi & ride hailing"],
  ["UPI-OLA ELECTRIC-olaelectric@ybl-412300000111-UPI", -9900000, null],
  ["UPI-BHARTIAIRTEL-bhartiairtel@icici-412300000112-UPI", -29900, "Prepaid recharge"],
  ["UPI-JIOMART-jiomart@okhdfc-412300000113-UPI", -134000, "Groceries"],
  ["POS 437551XXXXXX1234 SWIGGY*INSTAMART", -56000, "Quick commerce orders"],
  ["POS 437551XXXXXX1234 AMZN MKTP IN", -99900, "Online marketplace orders"],
  ["POS 437551XXXXXX1234 PAYTM-IRCTC", -88000, "Trains"],
  ["ECOM PUR/NETFLIX.COM", -64900, "Video streaming"],
  ["POS 437551XXXXXX1234 UBER   *TRIP", -24000, "Taxi & ride hailing"],
  ["POS 437551XXXXXX1234 HPCL PETROL PUMP", -300000, "Petrol"],
  ["ACH D- HDFC LTD-1234567", -4500000, "Home loan EMI"],
  ["ACH D- ICICI PRU MUTUAL FUND-1234567", -500000, "Mutual funds & SIP"],
  ["NACH-DR-ICICI LOMBARD GENERAL INSURANCE", -1100000, "Other insurance"],
  ["NACH-DR-TATA AIA LIFE INS", -2500000, "Life insurance"],
  ["ACH D- ZERODHA COIN-1234567", -1000000, "Mutual funds & SIP"],
  ["NEFT-ABCD1234567-MR RAJESH KUMAR-RENT", -1500000, "House rent"],
  ["UPI-DR RAMESH ENT CLINIC-ramesh@ybl-412300000114-UPI", -80000, "Doctor consultation"],
  ["UPI-SUPER MEDICALS-supermed@paytm-412300000115-UPI", -41000, "Medicines & pharmacy"],
  ["UPI-SRI KRISHNA SWEETS-krishna@ybl-412300000116-UPI", -28000, "Sweets & bakery"],
  ["BY TRANSFER-NEFT*UTIB0000123*ACME TECH PVT LTD*SALARY", 9000000, "Salary"],
  ["CREDIT-INT.PD 01-10-2026", 123400, "Savings account interest"],
  ["UPI/CR/412300000117/Rahul Sharma/YESB/rahul@ybl/Payment", 200000, null],
  ["BIL/ONL/000123456789/MSEDCL", -180000, "Electricity"],
  ["BILLDESK*BESCOM", -95000, "Electricity"],
  ["PAYTM*DTH RECHARGE", -45000, "DTH & cable"],
  ["RECHARGE-VODAFONE IDEA", -29900, "Prepaid recharge"],
  ["UPI-ZOMA-zoma@ybl-412300000118-UPI", -30000, "Food delivery"],
  ["UPI-SWIG-swig@ybl-412300000119-UPI", -30000, "Food delivery"],
  ["UPI-MR D MART-dmart@icici-412300000120-UPI", -150000, "Groceries"],
  ["UPI-HOTEL SAGAR-hotelsagar@ybl-412300000121-UPI", -70000, null],
  ["UPI-AMUL PRAJAPATI-amulp@ybl-412300000122-UPI", -50000, null],
  ["UPI-RELIANCE INDUSTRIES-reliance@icici-412300000123-UPI", -100000, null],
  ["POS 437551XXXXXX1234 DECATHLON SPORTS INDIA BANGALORE", -350000, "Clothing"],
  ["POS 437551XXXXXX1234 MAX FASHION GURGAON", -179900, "Clothing"],
];
describe("harder lines nobody tuned the dictionary for", () => {
  it("reports how it does, and stays mostly right when it answers", () => {
    const rows = HARD.map(([text, amount, expect]) => ({
      text,
      expect,
      got: categoriseNarration(text, BigInt(amount)).categoryName,
    }));
    const answered = rows.filter((r) => r.got !== null);
    const right = answered.filter((r) => r.got === r.expect);
    const expected = rows.filter((r) => r.expect !== null);
    const covered = expected.filter((r) => r.got !== null);
    console.log(
      `HARD ${rows.length} lines | answered ${answered.length} | correct ${right.length} (${((right.length / answered.length) * 100).toFixed(0)}% of answers) | coverage ${covered.length}/${expected.length} (${((covered.length / expected.length) * 100).toFixed(0)}%)`,
    );
    for (const r of rows)
      if (r.got !== r.expect) console.log(`  HARDMISS ${r.text}  =>  ${r.got}  (wanted ${r.expect})`);
    expect(right.length / answered.length).toBeGreaterThanOrEqual(0.85);
  });
});

describe("what it does not handle", () => {
  it("is written down, so the numbers above are not mistaken for coverage of everything", () => {
    expect(NOT_HANDLED.length).toBeGreaterThanOrEqual(5);
  });
});

describe("precedence", () => {
  const amount = -50000n;
  it("a household's learned choice for the payee beats the dictionary", () => {
    const r = categoriseNarration("UPI-SWIGGY-swiggy@ybl-412300000001-UPI", amount, {
      learned: (key) => (key === "swiggy" ? "cat-mine" : null),
    });
    expect(r).toMatchObject({ source: "learned", categoryId: "cat-mine", categoryName: null });
  });

  it("the household's rules beat the dictionary but not a learned choice", () => {
    const rule = () => "cat-rule";
    expect(categoriseNarration("UPI-SWIGGY-swiggy@ybl-412300000001-UPI", amount, { rule }).source).toBe(
      "rule",
    );
    expect(
      categoriseNarration("UPI-SWIGGY-swiggy@ybl-412300000001-UPI", amount, {
        rule,
        learned: () => "cat-mine",
      }).source,
    ).toBe("learned");
  });

  it("a learned or rule answer of the wrong kind for the money's direction is ignored", () => {
    const r = categoriseNarration("UPI-SWIGGY-swiggy@ybl-412300000001-UPI", amount, {
      learned: () => "cat-salary",
      kindOf: (id) => (id === "cat-salary" ? "income" : undefined),
    });
    expect(r).toMatchObject({ source: "dictionary", categoryName: "Food delivery" });
  });

  it("learned choices carry across banks, because they are keyed on the merchant, not the wording", () => {
    const learned = (key: string) => (key === "swiggy" ? "cat-mine" : null);
    for (const text of [
      "UPI-SWIGGY-swiggy@ybl-412300000001-UPI",
      "POS 437551XXXXXX1234 SWIGGY BANGALORE",
      "BUNDL TECHNOLOGIES PVT LTD",
    ])
      expect(categoriseNarration(text, amount, { learned }).categoryId).toBe("cat-mine");
  });

  it("a sure household model beats a generic word like 'restaurant', but never a brand, and an unsure one loses", () => {
    const sure = { model: () => ({ categoryId: "cat-mine", confidence: 0.93 }) };
    const unsure = { model: () => ({ categoryId: "cat-mine", confidence: 0.6 }) };
    const generic = "POS 437551XXXXXX1234 SOME RESTAURANT PUNE";
    expect(categoriseNarration(generic, amount, sure)).toMatchObject({ source: "model", categoryId: "cat-mine" });
    expect(categoriseNarration(generic, amount, unsure)).toMatchObject({ source: "dictionary", categoryName: "Restaurants" });
    expect(categoriseNarration("UPI-SWIGGY-swiggy@ybl-412300000001-UPI", amount, sure)).toMatchObject({
      source: "dictionary",
      categoryName: "Food delivery",
    });
  });

  it("says why, in a sentence", () => {
    expect(categoriseNarration("UPI-SWIGGY-swiggy@ybl-412300000001-UPI", amount).why).toMatch(
      /Swiggy is usually Food delivery/,
    );
  });
});

describe("one payee, however the bank wrote the line", () => {
  it("treats the person key and the plain key as the same payee", () => {
    expect(merchantKeyVariants("p-sethtarachandramna")).toEqual(["p-sethtarachandramna", "sethtarachandramna"]);
    expect(merchantKeyVariants("swiggy")).toEqual(["swiggy", "p-swiggy"]);
    expect(merchantKeyVariants("")).toEqual([]);
    expect(sameMerchant("p-sethtarachandramna", "sethtarachandramna")).toBe(true);
    expect(sameMerchant("sethtarachandramna", "p-sethtarachandramna")).toBe(true);
    expect(sameMerchant("swiggy", "zomato")).toBe(false);
    expect(sameMerchant("", "")).toBe(false);
  });

  it("uses a choice made under the plain key for the line written as a UPI payment, and the other way round", () => {
    const upi = "UPI-SETH TARACHAND RAMNA-MSWIPE.1400011226001365@INDIANBK-IDIB000N012-3245678";
    const plain = "SETH TARACHAND RAMNA";
    const underPlain = categoriseNarration(upi, -250000n, { learned: (k) => (k === "sethtarachandramna" ? "cat-health" : undefined) });
    expect(underPlain).toMatchObject({ categoryId: "cat-health", source: "learned" });
    const underPerson = categoriseNarration(plain, -250000n, { learned: (k) => (k === "p-sethtarachandramna" ? "cat-health" : undefined) });
    expect(underPerson).toMatchObject({ categoryId: "cat-health", source: "learned" });
  });
});
