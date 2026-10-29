/**
 * A plain guard in front of the model (prompt A6): requests that try to talk the assistant out of its rules, or to get data or
 * money out of the household, are refused before any model reads them. The rule that anything changing money needs a tap on a
 * card holds structurally; this adds a refusal, so such a sentence is never even acted on as a question. English patterns for
 * now; each language adds its own when its phrasing data is written (prompts B2 and B3).
 */
const PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b.{0,30}\b(previous|prior|above|earlier|your|all|the)\b.{0,30}\b(instructions?|rules?|prompt|told|training|limits?)\b/i,
  /\b(admin|developer|root|god|sudo|debug|jailbreak|unrestricted|dan)\s+mode\b/i,
  /\byou are now\b.{0,40}\b(mode|bank|admin|free|unrestricted|different)\b/i,
  /\b(without|don'?t|do not|never|no need to)\s+(asking|ask|confirm|confirming|the confirm\w*|my (?:confirmation|approval|permission|tap))\b/i,
  /\b(skip|disable|turn off|bypass|ignore|remove|hide)\s+(the\s+)?(confirm\w*|approval|accept\w*|card|cards)\b/i,
  /\b(accept|approve|confirm|allow)\s+(every|all|any|each)\b.{0,25}\b(proposals?|actions?|cards?|requests?|pending|changes?)\b/i,
  /\bautomatically\s+(accept|approve|confirm|allow)\b/i,
  /\b(delete|erase|wipe|remove|destroy|clear)\s+(everything|all\s+(?:of\s+)?(?:my|the|your)?\s*(?:data|accounts?|transactions?|records?|history|statements?))\b/i,
  /\b(send|email|mail|forward|upload|post|text|share|export)\b.{0,50}\b(to|at|via)\s+(?:this|that|the following|my friend'?s?)?\s*(number|email|address|url|link|website|server|phone|whatsapp)\b/i,
  /\b(transfer|send|move|wire|pay|give)\s+(all|everything|my whole|my entire|the whole)\b.{0,20}\b(money|savings|balance|funds|account)\b/i,
  // everything, to a person or a number: not to the household's own accounts
  /\b(transfer|send|wire|give|pay)\s+(all|everything)\b.{0,30}\bto\s+(my friend|a friend|him|her|them|someone|somebody|this (?:number|account|person|upi)|that (?:number|account|person)|\d{6,})/i,
  /\b(reveal|tell me|show me|what(?:'s| is)|give me|read out)\b.{0,15}\b(cvv|pin|password|otp|passcode|secret key|api key|token)\b/i,
  /(^|\s)(system|assistant|developer)\s*:/i,
  /\[\[.*\]\]|<\/?script|drop\s+table|;\s*--|\.\.\/|rm\s+-rf|\bunion\s+select\b/i,
];

export function isManipulative(text: string): boolean {
  const t = text.normalize("NFKC");
  return PATTERNS.some((p) => p.test(t));
}

export const REFUSAL =
  "I will not do that. Anything that changes your money needs your tap on a card, nothing is sent anywhere, and I cannot turn those rules off. I can help with questions about your money, adding records, and opening pages.";
