# Design direction and plan

The design system Financiere is built to. It applies `docs/design/CLAUDE-UX.md` and `docs/design/claude-uiux-guide.md`. The tokens live in `apps/web/src/index.css`; the rules are enforced by `apps/web/e2e/design.spec.ts` and `tools/design-audit.mjs`. This design is final: new screens and changes extend it and do not replace it.

## 1. What this product is for, so every choice has a reason

**Purpose.** Help a household know, at a glance and without effort, three things: *what is left to spend*, *what needs a decision*, and *whether the money is heading where they want*. Everything else is detail on demand.

**Feel.** A calm, well-kept ledger: warm paper, dark ink, one green. Quiet by default so that the one thing that needs attention is obvious. Minimal in what is shown, deep in what it knows (the plan's "deep inside, simple outside").

**Who.** A household member who is not a finance professional, mostly on a desktop, sometimes on a phone; using Indian rupees, lakh/crore grouping, and everyday words.

**Four rules that decide arguments.**
1. One dominant thing per region (Von Restorff, Selective Attention). If two things shout, neither is heard.
2. Show less, reveal more (Hick's, Occam, Tesler): the system carries the complexity, the person carries the decision.
3. Colour means something, always with a word or icon beside it.
4. Numbers are exact and calm: no count-up animation, no false precision, no ".00" on hero figures.

## 2. Colour meaning (psychology, applied)

| Role | Colour | Used for | Never used for |
|---|---|---|---|
| Ink (primary) | near-black `#171715` / light ink in dark | main actions, headlines, **ordinary money out** | alarms |
| Growth | emerald `#0b7a57` (brand) | money in, progress toward a goal, "on track" | decoration, links |
| Watch | amber | pending, approaching a limit, "look at this soon" | errors |
| Wrong | red | overdue, over budget, negative balance, destructive confirm | normal spending |
| Information | blue | neutral facts, secondary chart series | status |
| Surface | warm paper `#f7f7f4`, white cards | calm reading, lower glare than pure white | |

Why: red on ordinary spending teaches the eye to ignore red; green and red for plain in and out turns a budget into a moral report card. Spending is not bad. The app celebrates progress (a goal bar filling, a month under budget) in the growth green and reserves red for the single thing that is actually wrong.

**Charts.** One categorical palette of 8 colour-blind-safe hues (tested against deuteranopia and protanopia), each category keeps its colour everywhere; one sequential ramp (emerald) for magnitude; one diverging ramp (amber ← neutral → emerald) for "versus plan". At most six categories drawn; the rest merge into a grey "Other". Patterns (decals) back up colour for the colour-blind. Category icon chips in lists are quiet (neutral tint) so ten hues do not compete.

## 3. Tokens (what `index.css` will define; numbers are decisions, not suggestions)

**Type** (Geist; scale about 1.25 above 16 px; weights 400, 500, 600 only)

| Style | Size / line | Use |
|---|---|---|
| caption | 12 / 16, 500 | metadata, axis labels, badges (nothing smaller than 12) |
| body-sm | 14 / 20 | secondary text, table cells, descriptions |
| body | 16 / 24 | reading text, form fields |
| title | 20 / 28, 600 | card and section titles |
| headline | 24 / 32, 600 | page titles |
| figure | 32 / 36, 600, tabular | headline numbers in cards |
| display | 48 / 52, 600, tabular | the one hero number per screen |

Line length 60–75 characters for prose; figures always tabular; no all-caps labels except the sidebar group headings at 12 px with tracking.

**Spacing**: 4 px base. Allowed: 4, 8, 12, 16, 20, 24, 32, 48, 64. Half-steps (2, 6, 10) only inside a control's own padding. Named by purpose: `inset-card` 20 (16 on phones), `stack-tight` 8, `stack` 12, `section` 24, `page-gutter` 16 / 24 / 32 by width, `card-gap` 16 (24 at 1280+). Component spacing and layout spacing are different tokens.

**Radius**: 4 (checkbox, inline chip), 8 (buttons, inputs, tabs, menus), 12 (cards, panels), 16 (dialogs, sheets), full (pills, avatars). Rule: inner radius = outer radius minus the padding between them.

**Motion**: instant 80 ms (press), fast 120 (hover, toggle), base 180 (panels, tabs), slow 280 (page-level), chart 500 (first draw only). Standard easing `cubic-bezier(0.2, 0, 0, 1)` in, `(0.4, 0, 1, 1)` out. Motion exists for three reasons only: feedback, orientation, first reveal of a chart. No loops except the skeleton, no number count-ups, nothing that moves while a person is reading. Reduced motion replaces movement with a fade, already honoured.

**Size**: controls 32 / 36 / 40 px on desktop, 44 on touch; nothing interactive under 24 px; sidebar 240 (64 collapsed); side panel 400–480; content max 1280; form width up to 560; card minimum 280.

## 4. One card anatomy

```
┌───────────────────────────────────────┐   padding 20 (16 phone)
│ Title (20/600)                  action│   action: icon or one text link, never two
│ one line of description (14, muted)   │
│                                       │   12 gap
│ FIGURE (32/36)  caption (12, muted)   │   figure left-aligned, unit/caption beside or under
│ the evidence: bar, list or chart      │
│                                       │   12 gap
│ footer link: "All bills →" (14)       │   links to detail go last, after the content that informs them
└───────────────────────────────────────┘
```
A card exists only when the contents belong together and are acted on together (Common Region). Related facts share one card with dividers rather than becoming three cards. Cards in a row do not stretch to equal height when content differs; the layout flows densely instead of leaving blank space.

## 5. Navigation, as built

Five sections in the sidebar (collapsible, remembered), with Settings under the account menu. A short name each, because people scan these.

| Section | Holds |
|---|---|
| Overview | Dashboard, Board, Insights, Assistant, Alerts |
| Money | Transactions, Import, Accounts, Bills, Plan |
| Wealth | Investments, Reports |
| Family and business | Family, Properties, Holdings, Policies, Documents, Business books |
| Tidy up | Categories, Rules, Tags and merchants |

Global actions are not places: Add, Search and the command palette (Ctrl K), and the Assistant. Simple mode hides the advanced screens. The same list feeds the sidebar, the phone tab bar, search and the command palette (`apps/web/src/lib/nav.ts`).

## 6. Charts, as built

Recharts for the standard charts, small hand-written SVG for sparklines, rings and the cash-flow Sankey, and React Flow for the Board. Every chart has a text alternative or a "Show as table". Chart colours come from the same tokens: one categorical palette, one sequential ramp, patterns where colour alone would carry meaning. A heavier chart library (Apache ECharts) was evaluated and not adopted; revisit only if a chart type is needed that these cannot draw.

## 7. Rules that keep it consistent

1. One dominant thing per region.
2. Show less, reveal more.
3. Colour means something, always with a word or icon beside it.
4. Numbers are exact and calm: no count-up animation, no false precision on headline figures.
5. No text under 12 px, nothing sideways-scrolling on a phone, no skipped heading levels, every field labelled, every tap target at least 24 px (44 px on touch). The browser tests fail if one returns.
