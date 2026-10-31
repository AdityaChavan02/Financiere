/**
 * Spoken Marathi amounts to digits: "चारशे पन्नास" and "charshe pannas" are 450, "एक लाख वीस हजार" is 120000, "दीडशे" is 150,
 * "साडे तीनशे" is 350. Like Hindi, Marathi has its own word for every number from 1 to 99, so they are listed in Devanagari and
 * in the spellings people type in Roman letters; hundreds from 200 to 900 are one word (दोनशे), and 100 is शंभर. A word that is not
 * listed makes the whole run "not a number": nothing is guessed. The engine is the one Hindi uses (numbers-hi.ts).
 */
import { foldNukta, type NumberWords, numberReader, table } from "./numbers-hi.js";

const UNITS: [number, string][] = [
  [0, "शून्य shunya zero"],
  [1, "एक ek"],
  [2, "दोन don"],
  [3, "तीन teen tin"],
  [4, "चार char chaar"],
  [5, "पाच paach pach"],
  [6, "सहा saha"],
  [7, "सात saat sat"],
  [8, "आठ aath ath"],
  [9, "नऊ nau"],
  [10, "दहा daha"],
  [11, "अकरा akra akara"],
  [12, "बारा bara"],
  [13, "तेरा tera"],
  [14, "चौदा chauda"],
  [15, "पंधरा pandhra pandhara"],
  [16, "सोळा sola"],
  [17, "सतरा satra"],
  [18, "अठरा athra"],
  [19, "एकोणीस ekonis"],
  [20, "वीस vees"],
  [21, "एकवीस ekvis"],
  [22, "बावीस baavis bavis"],
  [23, "तेवीस tevis"],
  [24, "चोवीस chovis"],
  [25, "पंचवीस panchvis"],
  [26, "सव्वीस savvis"],
  [27, "सत्तावीस sattavis"],
  [28, "अठ्ठावीस अठाविस athavis"],
  [29, "एकोणतीस ekontis"],
  [30, "तीस tees"],
  [31, "एकतीस ektis"],
  [32, "बत्तीस battis"],
  [33, "तेहतीस tehtis tehetis"],
  [34, "चौतीस chautis"],
  [35, "पस्तीस pastis"],
  [36, "छत्तीस chhattis"],
  [37, "सदतीस sadtis"],
  [38, "अडतीस adtis"],
  [39, "एकोणचाळीस ekonchalis"],
  [40, "चाळीस chalis"],
  [41, "एक्केचाळीस ekkechalis"],
  [42, "बेचाळीस bechalis"],
  [43, "त्रेचाळीस trechalis"],
  [44, "चव्वेचाळीस chavvechalis"],
  [45, "पंचेचाळीस panchechalis"],
  [46, "सेहेचाळीस sehechalis"],
  [47, "सत्तेचाळीस sattechalis"],
  [48, "अठ्ठेचाळीस atthechalis"],
  [49, "एकोणपन्नास ekonpannas"],
  [50, "पन्नास pannas"],
  [51, "एक्कावन्न ekkavan"],
  [52, "बावन्न bavvan bavan"],
  [53, "त्रेपन्न trepanna"],
  [54, "चौपन्न chaupanna"],
  [55, "पंचावन्न panchavanna"],
  [56, "छप्पन्न chhappan"],
  [57, "सत्तावन्न sattavanna"],
  [58, "अठ्ठावन्न atthavanna"],
  [59, "एकोणसाठ ekonsath"],
  [60, "साठ saath sath"],
  [61, "एकसष्ठ eksasth"],
  [62, "बासष्ठ basasth"],
  [63, "त्रेसष्ठ tresasth"],
  [64, "चौसष्ठ chausasth"],
  [65, "पासष्ठ pasasth"],
  [66, "सहासष्ठ sahasasth"],
  [67, "सदुसष्ठ sadusasth"],
  [68, "अडुसष्ठ adusasth"],
  [69, "एकोणसत्तर ekonsattar"],
  [70, "सत्तर sattar"],
  [71, "एक्काहत्तर ekkahattar"],
  [72, "बाहत्तर bahattar"],
  [73, "त्र्याहत्तर tryahattar"],
  [74, "चौर्‍याहत्तर चौऱ्याहत्तर chauryahattar"],
  [75, "पंच्याहत्तर panchyahattar"],
  [76, "शहात्तर shahattar"],
  [77, "सत्याहत्तर satyahattar"],
  [78, "अठ्ठ्याहत्तर athyahattar"],
  [79, "एकोणऐंशी ekonainshi"],
  [80, "ऐंशी ainshi"],
  [81, "एक्क्याऐंशी ekkyainshi"],
  [82, "ब्याऐंशी byainshi"],
  [83, "त्र्याऐंशी tryainshi"],
  [84, "चौऱ्याऐंशी chauryainshi"],
  [85, "पंच्याऐंशी panchyainshi"],
  [86, "शहाऐंशी shahainshi"],
  [87, "सत्त्याऐंशी sattyainshi"],
  [88, "अठ्ठ्याऐंशी atthyainshi"],
  [89, "एकोणनव्वद ekonnavvad"],
  [90, "नव्वद navvad"],
  [91, "एक्क्याण्णव ekkyannav"],
  [92, "ब्याण्णव byannav"],
  [93, "त्र्याण्णव tryannav"],
  [94, "चौऱ्याण्णव chauryannav"],
  [95, "पंच्याण्णव panchyannav"],
  [96, "शहाण्णव shahannav"],
  [97, "सत्त्याण्णव sattyannav"],
  [98, "अठ्ठ्याण्णव atthyannav"],
  [99, "नव्व्याण्णव navvyannav"],
];
// शे on its own ("तीन शे") and शंभर are 100 and 100; हजार, लाख and कोटी are the larger places
const SCALES: [number, string][] = [
  [100, "शंभर shambhar she"],
  [1000, "हजार hazaar hazar hajar"],
  [100000, "लाख lakh lac"],
  [10000000, "कोटी koti crore"],
];
// दोनशे ... नऊशे: the count and the hundred in one word
const FUSED: [number, string][] = [
  [100, "एकशे ekshe"],
  [200, "दोनशे donshe"],
  [300, "तीनशे teenshe tinshe"],
  [400, "चारशे charshe"],
  [500, "पाचशे paachshe pachshe"],
  [600, "सहाशे sahashe"],
  [700, "सातशे saatshe satshe"],
  [800, "आठशे aathshe athshe"],
  [900, "नऊशे naushe"],
];
/** दीड (1.5) and अडीच (2.5) stand for a whole count, सव्वा (1.25) a quarter over one. */
const FRACTIONS: [number, string][] = [
  [1.5, "दीड did deed"],
  [2.5, "अडीच adich"],
  [1.25, "सव्वा savva sawwa"],
];
const WORDS: NumberWords = {
  unit: foldNukta(table(UNITS)),
  scale: foldNukta(table(SCALES)),
  fraction: foldNukta(table(FRACTIONS)),
  fused: foldNukta(table(FUSED)),
  half: new Set(["साडे", "sade", "saade"]),
  skip: new Set(["आणि", "ani"]),
  rupee: new Set(["रुपये", "रुपया", "रू", "रु", "rupaye", "rupaya", "rupees", "rupee", "rs", "inr", "₹"]),
};
const READER = numberReader(WORDS);

/** "साडेतीन" written as one word is "साडे" and "तीन"; split it so the engine sees the two. */
const splitSade = (s: string): string => s.replace(/(^|\s)(साडे|sade|saade)(?=\S)/giu, "$1$2 ");

/** The number the words spell, or null when any of them is not a Marathi number word. */
export const marathiWordsToNumber = (tokens: readonly string[]): number | null =>
  READER.wordsToNumber(splitSade(tokens.join(" ")).split(/\s+/).filter(Boolean));

/** A spoken Marathi amount in a sentence, in rupees, or null (the same rules as Hindi: a hundred-or-more word, or a rupee word after). */
export const marathiAmountIn = (text: string): { rupees: number; span: string } | null =>
  READER.amountIn(splitSade(text));
