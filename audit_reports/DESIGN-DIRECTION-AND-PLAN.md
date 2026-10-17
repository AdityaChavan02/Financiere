# Design direction and plan

Date 2026-10-16. Applies `docs/design/CLAUDE-UX.md` and `docs/design/claude-uiux-guide.md`; the evidence is in `DESIGN-AUDIT.md`.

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

## 5. Information architecture

Today there are 22 destinations in five groups. Proposal (to be tested with a five-person tree test before it is built):

| Place | Holds |
|---|---|
| **Today** | what needs a decision, what is left to spend, the money picture |
| **Money** | transactions, accounts, bills (as tabs) |
| **Plan** | budget, goals, funds, strategy, roadmap |
| **What I own** | investments, properties, holdings, policies |
| **Family** | people, documents, business books |
| **Insights** | insights, reports, alerts |
| **Settings** | household rules, members, security, notifications, audit log |

Global actions (not places): **Add** (transaction, scan a document, import a statement), **Search / command palette**, **Assistant**. Board, rules, organise and categories move under the place that uses them. Seven primary items, each named for what the person wants, not for how the data is stored.

## 6. Charts: a proper insight system

**Choice, measured.** Apache ECharts 6.1 (Apache-2.0), imported piece by piece: a full-featured build is 266 KB gzipped (180 KB minimal) against 95 KB for the current charts, loaded only on screens that draw charts and shipped inside the installer (no download). It brings what the current library lacks: zoom and brush, linked tooltips, mark lines and areas for annotations, treemap, sankey, heatmap, calendar, custom series, built-in accessible descriptions and pattern fills. Considered and set aside: visx (28 KB, MIT; primitives only, we would build every interaction), Observable Plot (ISC; excellent for exploration, weaker interaction), Nivo and Recharts (the current limits), Highcharts (commercial licence). Small things (sparklines, progress bars, the ring) stay as tiny hand-written SVG. To confirm in a spike before committing: decal patterns and the generated descriptions in our theme.

**The set** (each answers a question a person actually has):

| Chart | Answers | Interactions |
|---|---|---|
| Cash-flow waterfall | Where did this month's income go? In → bills → spending → kept, against last month | click a step to open its transactions |
| Spending treemap / sunburst | What is the money going to? | drill category → merchant, breadcrumb, period compare |
| Net worth over time | Am I getting wealthier, and why? Stacked by kind, debts below zero, events annotated (property revalued, loan taken) | brush to zoom, linked crosshair |
| Budget pace bullets | Am I ahead or behind for this point in the month? | spent vs budget vs "expected by today" marker |
| Daily-spend calendar | Which days and weekdays drive spending? | hover day, click to list |
| Projection fan | Will I reach the goal? Percentile bands, target line, years-to-goal note | assumption sliders update live |
| Cash-flow sankey | Where did each rupee go (transfers excluded) | hover a flow to isolate it |

Shared rules: one tooltip style, keyboard navigation of points, "Show as table" on every chart (exists today), an annotation layer, export as image and CSV, the household's number format, designed empty, partial and stale states, no animation after the first draw.

## 7. The Windows installer, answered

Short answers to "don't we need SQLite, won't Postgres not bundle?":

- **No SQLite needed.** The database is PGlite, Postgres compiled to WebAssembly and linked into the app as a library. It is not a separate server, so there is nothing to install, no service, no port, no environment variable and no PATH entry. It was tested with the real migrations and a 63,000-transaction household. SQLite would mean rewriting about 19,000 lines of Postgres SQL.
- **What a real Postgres would need** (and why we avoid it): a bundled server process, a port, a data folder, start and stop handling, and a separate build of pgvector for Windows.
- **What the one installer does** (Tauri 2 bundles an NSIS or MSI installer): installs the app and its bundled engine, includes the WebView2 bootstrapper if Windows lacks it, creates the Start-menu entry, registers an uninstaller. On first launch the app (not the installer, which must not write personal data) creates the data folder under `%APPDATA%`, builds the database, and starts the engine. Windows notifications, start-with-Windows (off unless the person turns it on) and automatic updates are Tauri plugins. Nothing needs the person to open a terminal or edit settings.
- **Two things that are not optional:** a code-signing certificate (otherwise SmartScreen warns on every install; roughly $100–400 a year) and a recovery code the person keeps (with no server copy, a lost laptop with no code is lost data).
- **Unverified and first on the list:** whether WebView2 lets the document reader use several threads (cross-origin isolation); a spike answers this in a day.

## 8. Phases

| Phase | Content | Done when |
|---|---|---|
| **0 Foundations** (done) | Guides in the repo, `CLAUDE.md`, measurement script, audit, this plan | Audit and plan reviewed |
| **1 Tokens and defects** (started) | Type, spacing, radius and motion tokens; fix every measured defect (text under 12 px, overflow at 390 px, tap targets, heading order, unlabelled input, clipped dates); design checks in the browser tests so they cannot return | `design.spec.ts` passes; measurement shows zero text under 12 px and zero overflow |
| **2 Colour meaning and parts** | Ordinary spending neutral, red reserved; chart palette; one Card anatomy; Banner and Alert; Skeleton shaped like content; Empty-state variants (first-use, no-results, error) | Findings 1, 3 (colour), 4, 9 closed; a dashboard has no red except wrong things |
| **3 Chart system** | ECharts wrapper and theme from tokens; the seven charts; remove the old chart library | Chart checklist rows green; all charts keyboard-reachable and have a table view |
| **4 Today and navigation** | The new dashboard ("needs a decision" first), the seven-place navigation, first-run welcome, in-context help | Finding 2 and 7 closed; first-click test on the new navigation |
| **5 Money screens** | Transactions as a proper data table (sort, sticky header, count, filter chips, saved views, column control); accounts; bills | Finding 5 closed; Data Table checklist green |
| **6 The rest** | Plan, wealth, family, reports, settings (notification preferences, audit log screen, sign-in: forgot password, remember me), help and support | Findings 6, 10, 11 closed |
| **7 Tablet and phone** | Layouts for 820 and 390 px, bottom navigation, the 25 mobile checklists audited and fixed | Every screen under 3 phone-screens tall unless it is a list; no sideways scroll (tested) |
| **Track B: installer** (parallel) | Spike (threads, sidecar, installer) → engine on PGlite in the app → data in `%APPDATA%` → Windows notifications, opt-in autostart, updater, signing → sync | A person installs, opens, and uses the app with no other step |

Each phase ends with: the checklist rows it turned green, before/after screenshots from `tools/design-audit.mjs`, the measured counts, the browser tests, and a deploy.
