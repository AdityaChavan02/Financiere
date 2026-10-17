# Design audit: Financiere against the two design guides

| | |
|---|---|
| Date | 2026-10-16 |
| Standards applied | `docs/design/CLAUDE-UX.md` (30 laws, states, accessibility, ethics, audit procedure) and `docs/design/claude-uiux-guide.md` (working sequence and the 129 bundled checklists). Item descriptions and tips are in the second file at the line ranges noted per checklist. |
| What was looked at | The live app with the demo household, 24 screens at 1440, 820 and 390 px wide, light and dark (144 views, screenshots and computed styles: `node tools/design-audit.mjs`), plus the source of the components and pages. |
| Checklists covered in this pass | All 32 design-system checklists, 11 of 13 flows (adding to cart and cancelling a subscription do not apply), all 32 web-app checklists. **Not yet covered:** the 25 mobile-app checklists (they belong to the phone and tablet phase, when those layouts exist) and the 27 website checklists (there is no marketing site; the few that apply to sign-in, sign-up, 404, privacy, security and status are listed in the plan). |
| How to read a status | 🟢 present and doing the job · 🟡 partly there · 🔴 missing and it matters · ⚪ not needed here, with the reason · ❔ not confirmed from what was inspected, with what would settle it. No scores. |

## 1. What is good and should survive

- **One clear hero on the dashboard.** "Left to spend" is the largest thing on the page, in tabular figures, with the budget bar and the three numbers behind it directly beneath. A person who opens the app for one number gets it first.
- **Every claim shows its evidence.** Insights carry a "Based on:" line; the plan page says what its figures assume. That is the Cognitive Bias and trust guidance done properly and is rare.
- **Colour is semantic and parallel in light and dark**, with status never colour-only (arrows and words accompany it), and one visible focus style everywhere.
- **Forms and dialogs are accessible by default** (Radix primitives, labelled fields, axe-scanned in 42 browser tests), money is exact, and the phone gets full-screen sheets while desktop gets side panels that do not hide the page.

## 2. Measured facts (from the rendered app)

| Measure | Found | Why it matters |
|---|---|---|
| Font sizes in use | 10, 11, 12, 13, 14, 16, 18, 20, 24, 36, 48 px (11 sizes, no ratio) | No type scale (Typography checklist) |
| Text under 12 px | **524 instances**: sidebar group headings, count badges, chart axes | Under the minimum readable size |
| Spacing off a 4 px grid | padding 2/6/10 px: **2,678 instances**; gap 2/6/10 px: 2,044 | No spacing scale in practice |
| Corner radii | 4, 10, 12 px and pill | Roughly a scale, but "10" is a leftover |
| Card inner padding | 16, 20 and 24 px depending on the card | Cards do not share one padding rule |
| Tap targets under 24 px (WCAG 2.2 AA) | payee links in the transactions table are 20 px tall; row checkboxes 13 px; inline links 16 px | Fitts's Law, accessibility |
| Horizontal scroll | `/properties` on a phone, 9 px | Layout breaks at 390 px |
| Heading order | h1 jumps to h3 in three empty states | Screen-reader navigation |
| Input with no label | one on Transactions | Accessibility |
| Text colours / background colours in use | 19 / 208 | Backgrounds are mostly alpha tints; worth reducing |
| Dashboard length on a phone | 6,658 px (about 8 screens) | Thirteen cards, none ranked for a small screen |
| Motion | one duration (0.15 s) on controls; overlays 160–220 ms; reduced motion honoured | Good; not yet named as tokens |

## 3. Findings by severity (with the laws that explain them)

Severity: S3 major, S2 moderate, S1 minor. All evidence is **Heuristic** unless marked; confidence is stated.

| # | Sev | Where | What | Law / standard | Fix (acceptance) | Confidence |
|---|---|---|---|---|---|---|
| 1 | S3 | Everywhere money is shown | Every ordinary expense is **red** (transactions, latest activity, bars). When most of the screen is red, red stops meaning "something is wrong", and a person scanning for the overdue bill cannot find it. | Von Restorff, Selective Attention, colour system (feedback colours) | Ordinary money out is neutral ink; green only for money in; red reserved for overdue, over budget, negative balance. Acceptance: on the demo dashboard and transactions list, the only red items are overdue, over-budget or negative figures. | High |
| 2 | S3 | Dashboard | Thirteen cards of equal weight; the insights card is six three-line items; "Sinking funds" sits beside a tall chart and leaves 250 px of blank card. A person cannot tell what needs a decision today. | Choice Overload, Chunking, Common Region, Hick's, Dashboard checklist ("Needs attention … ensure what needs attention is critical") | One "needs a decision" strip (at most 3 items, ranked by consequence), then the money picture, then detail on demand. On a phone the dashboard is at most 3 screens. | High |
| 3 | S2 | Charts | Income is blue and spending is green in the bar chart while green means money in everywhere else; Sankey flows are grey and one "Transfer" ribbon dominates (transfers are not spending); axis text is very faint (Plan projection); donut legends truncate ("Cash and liq…"). | Law of Similarity, Prägnanz, colour system, WCAG contrast | One palette with fixed meaning; axis text at least 4.5:1; legends wrap; transfers excluded from "where it went". | High |
| 4 | S2 | Type, spacing, radius, motion | No scale or tokens: 11 font sizes, off-grid spacing, three card paddings, text at 10–11 px. | Typography, Spacing/Grid, Tokens checklists; Aesthetic–Usability | Tokens in `index.css`; sizes 12/14/16/20/24/32/48 only; spacing on 4 px steps; one card anatomy. Acceptance: `design.spec.ts` finds no text under 12 px and no off-grid values in shared components. | High |
| 5 | S2 | Transactions (the screen used most) | Not sortable, no sticky header, no total ("50+ shown"), no active-filter chips, date inputs clip ("dd/mm/"), 20 px payee buttons. | Data Table, Filtering, Fitts's Law | Sort by date/amount/payee with a visible indicator; sticky header; "1–50 of 1,240"; chips with clear; targets ≥ 24 px (44 px on touch). | High |
| 6 | S2 | Sign-in | No "forgot password" and no explicit remember-me. | Login, Resetting password checklists | Link beside the field; session length chosen and stated. (Reset by email also needs mail delivery, which is an open item; until then the link explains the recovery code.) | High |
| 7 | S2 | Navigation | 22 sidebar items in five groups; "Tidy up" and "Business books" sit below the fold. Names mix places ("Properties"), tasks ("Scan") and tools ("Board"). | Hick's, Mental Model, Serial Position | Eight or fewer primary places named by what the person wants; the rest under one "More" and the command palette. Tested with a first-click test. | Medium (needs a tree test with real people) |
| 8 | S2 | Phone | `/properties` scrolls sideways; the dashboard is about eight screens tall. | Responsive coverage | No horizontal scroll at 390 px on any screen (enforced by test). | High |
| 9 | S1 | Empty states | Heading level jumps h1 to h3; "no results" and "nothing yet" share one look. | Empty State checklist | Level set by context; two variants. | High |
| 10 | S1 | Help | No help centre, no contact route, no "what does this number mean" beyond evidence lines. | Help Center, Contacting support, Paradox of the Active User | In-context help first; a small searchable help page last. | Medium |
| 11 | S1 | Settings | No notification preferences (needed once Windows notifications exist), no audit log screen although events are recorded. | Notification Settings, Audit Log | Preferences by category with a global mute; log screen with filters and export. | High |

## 4. Checklists, item by item

Names are the checklist's own; the description of each is in `docs/design/claude-uiux-guide.md` at the line given.

### 4.1 Design system (lines 501–1626)

**Accessibility** (501)
| | Item | Why |
|---|---|---|
| 🟡 | Target conformance level | AA is claimed in `index.css` and axe runs in tests, but it was not written down for contributors until `CLAUDE.md` was added today |
| 🟡 | Colour contrast standards | Tokens were chosen for AA and axe passes every theme; chart axis text and some muted text measure too faint |
| 🟢 | Focus indicator design | One 2 px ring with offset, everywhere |
| 🟢 | Keyboard navigation patterns | Radix primitives, skip link, command palette; a keyboard test exists |
| 🟡 | ARIA pattern library | Roles come from Radix; the inline side panel is custom (`role=dialog`, `aria-modal=false`); no written pattern list |
| 🔴 | Screen reader testing | Only axe has run; nobody has used VoiceOver or NVDA on it |
| ⚪ | Accessibility annotations in design | There is no design tool; the rules live in code and `CLAUDE.md` |
| 🟡 | Accessibility in contribution guidelines | Added to `CLAUDE.md` today; not yet enforced beyond the new design checks |

**Accordion** (544): ⚪ Header · ⚪ Expand/collapse icon · ⚪ Content area · ⚪ States · ⚪ Expanding logic. None needed: native `<details>` is used once (Board list); revisit if help articles are added.

**Alert** (578)
| | Item | Why |
|---|---|---|
| 🟡 | Descriptive message | Mostly specific; a few generic "Something went wrong" |
| 🟡 | Placement and stacking | Inline alerts near forms; no rule for several at once |
| 🟡 | Dismissible option | Toasts dismiss; inline alerts do not |
| 🟡 | Icon reinforcement | Present on some (overdue strip), absent on others |
| 🟢 | Semantic variants | Success, warning, danger, info tokens |
| 🟢 | Inline action (if applicable) | "Review" link inside the overdue alert |

**Avatar** (607): 🟢 Placeholder image (initials) · ⚪ Visualiser · ⚪ Link to upload or select avatar · ⚪ Acceptable file types · ⚪ Status change updating avatar · ⚪ Alternatives · ⚪ Editing uploaded avatar. People do not upload photos in a private install.

**Badge** (643): 🟢 Detail (count on the bell, pills elsewhere) · 🟢 Color (tones) · 🟢 Offset position. Badge text is 10 px (below the minimum).

**Banner** (669)
| | Item | Why |
|---|---|---|
| 🟡 | Style | No Banner component; tinted blocks are made ad hoc |
| 🟢 | Content | Titles and short descriptions |
| 🟡 | Types | No agreed neutral/info/success/warning/error set |
| 🟢 | Call to action button | Used sparingly |
| 🟡 | Placement | No app-wide place for "affects everything" (offline, locked, update ready); needed for the installer |
| 🟡 | Dismissable | Inconsistent |

**Breadcrumb** (706): 🟢 Current location · 🟡 Level links (the group name is not a link) · 🟢 Separator character · ⚪ Truncation for long paths (two levels only).

**Button** (733): 🟢 Base style · 🟢 Shape · 🟢 Variants · 🟢 Copy (verb labels) · 🟢 States (hover, focus, disabled, loading).

**Card** (763)
| | Item | Why |
|---|---|---|
| 🟢 | Style | One surface, border, light shadow |
| 🟡 | Consistency | One base, but inner padding is 16, 20 or 24 px by card |
| 🟡 | Spacing | Hard-coded `p-5 pb-3` / `p-5 pt-2`; no padding framework |
| 🟡 | Responsiveness | Container queries on the dashboard; phone result is eight screens |
| 🟡 | Content hierarchy | Links sit top-right ("Open", "All bills"), the checklist advises the end of the card |

**Carousel** (797): ⚪ Ways of interaction · ⚪ Visual progress indicator · ⚪ Dimensions and alignment · ⚪ Animation behaviour · ⚪ Focused item state. Not wanted: carousels hide content.

**Checkbox** (831): 🟡 Label (table rows have an accessible name but no visible label) · 🟢 Default selection · 🟡 Style (13 px native in forms, 20 px custom in the table) · 🟡 States.

**Color System** (858)
| | Item | Why |
|---|---|---|
| 🔴 | Primitive palette | Semantic hex values are set directly; no ramps |
| 🟢 | Semantic color tokens | `--success`, `--danger`, `--muted-foreground`… |
| 🟡 | Interactive state colors | Hover by wash or brightness; no defined pressed or selected values |
| 🟢 | Feedback colors | Success, warning, danger, with soft backgrounds |
| 🟡 | Contrast ratios (accessibility) | Chosen for AA, not documented per pair; chart text fails |
| 🟢 | Dark and light mode definition | Two full parallel sets |
| 🟢 | Brand color integration | One emerald accent; ink as primary |
| 🟡 | Color blindness considerations | Words and arrows accompany colour; the 8-hue chart palette is untested |

**Date Picker** (909)
| | Item | Why |
|---|---|---|
| 🟡 | Calendar grid | The browser's own |
| 🟢 | Text input alongside | Native field accepts typing |
| 🟡 | Date range selection (if applicable) | Two separate inputs, clipped on Transactions |
| ⚪ | Disabled dates | No case yet |
| 🔴 | Today shortcut | None |
| 🟡 | Locale and format | Follows the browser, not the household's chosen format |
| ⚪ | Time selection (if applicable) | Dates only |

**Drawer** (943): 🟢 Placement (right) · 🟡 Dimensions · 🟢 Overlay (inline on desktop by design, modal sheet on phone) · 🟢 Header · 🟢 Content area · 🟢 Open and close trigger (button, Esc) · 🟡 Footer (actions sit in the form, not pinned).

**Dropdown Menu** (979): 🟢 Trigger affordance · 🟢 Menu item anatomy · 🟢 Section dividers and groups · 🟡 Destructive item styling (few destructive items yet) · ⚪ Nested submenu · 🟡 Disabled items (no reason shown) · 🟢 Positioning and overflow · 🟡 Keyboard shortcut display (palette only).

**Icon** (1024): 🟢 Responsiveness · 🟢 Visual style consistency (one family, one stroke) · 🟢 Color (inherits text) · ⚪ Naming (library names).

**Input Field** (1055): 🟢 Input field · 🟡 Label (one unlabelled input on Transactions) · 🟡 Placeholder text · 🟡 Data format (money handled; others plain) · 🟡 Illustration or icon · 🟡 Hint.

**Loading** (1094): 🟢 Visual indicator · 🟡 Text (only an accessible name "Loading") · 🟡 Time (no threshold rule) · 🟢 Accessibility (`role=status`) · ⚪ Visuals.

**Modal** (1128): 🟢 Title · 🟢 Actionable item · 🟢 Close action · 🟢 Responsiveness (full sheet on phone) · 🟢 Background change behind modal · 🟡 Description.

**Radio** (1165): 🟢 Label · 🟢 Grouping · 🟢 Default selection · 🟡 Style · 🟡 Clickability · 🟡 States.

**Searchbar** (1200): 🟢 Input field · 🟢 Label or placeholder text · 🟡 Quick links, autocomplete and suggestions (grouped results, no suggestions) · ⚪ Submit search button (live search) · 🔴 Previous searches · 🟢 Appropriate visibility.

**Skeleton** (1237): 🟡 Match content structure (a generic three-block fallback) · 🟢 Animation · 🟢 Style · 🟢 Color scheme · 🔴 Transition to real content (it swaps, no fade).

**Slider** (1265): ⚪ Style · ⚪ Intervals · ⚪ Handles · ⚪ Labelling · ⚪ Interaction states. None used; the plan questionnaire uses choices.

**Spacing / Grid** (1295)
| | Item | Why |
|---|---|---|
| 🟡 | Spacing scale | 4 px steps exist, but 2/6/10 px half-steps are used 2,678 times |
| 🔴 | Semantic spacing tokens | None |
| 🟡 | Column grid | 12 columns on the dashboard only |
| 🟡 | Breakpoints | Tailwind's, plus container queries; not named or written down |
| 🔴 | Component vs layout spacing | Same values used for both |
| 🟡 | Density variants | "Simple mode" exists; no compact/comfortable |
| 🔴 | Baseline grid alignment | Not designed |

**Stepper** (1337): ⚪ all seven items; plain number fields are enough.

**Table** (1375): 🟡 Table header (not sticky on Transactions) · 🟢 Row style · 🟢 Spacing · 🟢 Search · 🟡 Actions (row opens a form; no hover actions) · 🟡 Filter and sort (filter yes, sort no) · 🟡 Responsiveness (scrolls at 640 px) · 🟡 Pagination ("Load more", no total).

**Tabs** (1416): 🟢 Labels · 🟢 Content area · 🟢 Style · 🟡 Item order · 🟢 States.

**Toast** (1448): 🟡 Copy · 🟢 Placement (bottom right) · 🟢 Usage · 🟡 Variants · 🟢 Length of appearance (4.5 s) · 🟢 Dismissable.

**Toggle** (1485): 🟢 Context · 🟢 Transition · 🟢 State.

**Tokens** (1511): 🔴 Three-tier token architecture · 🟡 Naming convention (colours only) · 🟡 Token documentation (a comment block) · 🔴 Token governance (rule added to `CLAUDE.md` today) · ⚪ Design tool sync · ⚪ Versioning and changelog.

**Tooltip** (1550): 🟢 Information · 🟡 Contrast · 🟢 Visibility · 🟢 Dismiss action (Esc).

**Typography** (1581)
| | Item | Why |
|---|---|---|
| 🔴 | Type scale | 11 sizes, no ratio |
| 🔴 | Semantic text styles | Sizes chosen by number |
| 🟢 | Typeface selection and loading | Geist, self-hosted, variable |
| 🟡 | Line height per style | Sensible defaults, not defined per style |
| 🟡 | Letter spacing per style | Tight tracking on headings only |
| 🟡 | Responsive type behaviour | Fixed sizes |
| 🔴 | Minimum readable size | 10–11 px text in 524 places |
| 🟡 | Accessibility responsiveness | rem units, but 200 % zoom has not been tested |

### 4.2 Flows (lines 1678–1990)

Not applicable: Adding to cart, Canceling subscription, Entering promo code, Making a card payment (no purchases).

**Contacting support** (1678): 🔴 Show a link to contact support · 🔴 Show methods of contact · 🔴 Outline how to communicate and what is expected.
**Deleting account** (1700): 🟡 Show a link to delete account (erasure exists in Settings; wording not checked) · ⚪ Politely ask for feedback (no analytics to feed) · ❔ Explain what it means before confirming (open the screen to settle) · ❔ Confirm account has been deleted.
**Filtering items** (1753): 🟢 Show action near item collection · 🟢 Show available filter options · 🟡 Consider different filter types · 🟡 Show active filters clearly (no chips) · 🟡 Provide easy filter removal · 🔴 Show result count · 🟡 Empty state.
**Resetting password** (1818): 🔴 Place reset link close to password field · ❔ Ask for account details to verify · ❔ Show information has been sent · ❔ The message sent explains next steps · 🟢 Reset the password! (a reset page exists) · ❔ Password successfully reset. Email is not delivered yet, so this flow is incomplete by design today.
**Saving changes** (1849): 🟡 Show action that enables change · ❔ Disable save action until changes are made · ❔ State changes to active once a change is made · 🟢 Action changes to loading state when pressed · 🟢 Notify changes have been saved.
**Showing input error** (1877): 🟡 Keep the input in default state · 🟢 Allow user to enter information · 🟡 Signal error after loss of focus (errors appear on submit) · 🟡 Return to default state upon reattempt.
**Submitting a form** (1902): 🟢 Show button to submit · 🟢 Show loading state after submission · 🟢 Show success message when it submits · 🟢 If it doesn't, show an error message · 🟢 An error may occur because of the wrong information.
**Uploading media** (1930): 🟢 Empty state · ❔ Drag and drop interaction · 🟡 Progress indicator · 🟢 File restrictions & constraints · 🟢 Outcome status · 🟡 Upload actions · 🟢 Showing multiple uploaded files.
**Verifying account** (1962): ⚪ Establish a trigger point · ⚪ Method selection · ⚪ Confirm delivery and contact information used · ⚪ Ability to input verification code · ⚪ Incorrect value (and resend option) · ⚪ Verification success state. A private install has no email or phone verification; the second step is covered under 2FA.

### 4.3 Web app (lines 2997–4300)

**2FA** (2997): 🟢 Method selection (authenticator, passkey, recovery codes) · 🟡 Setup instructions · 🟢 QR code or setup key · 🟢 Verification step · 🟢 Recovery codes · 🟢 Setup confirmation · 🟢 Disable or reset option (asks for password and a code).
**Account** (3041): 🟡 Profile photo (initials only) · 🟢 Display name · 🟡 Account details · 🟡 Linked accounts (passkeys and optional sign-in provider) · 🟢 Save confirmation · 🟡 Delete or deactivate account.
**Admin Panel** (3080): 🟢 Role-based access · 🟢 User management · 🟢 Organisation settings (household rules) · 🔴 Usage overview · ⚪ Billing and plan management · 🔴 Audit log (recorded, no screen) · 🟡 Danger zone.
**Analytics** (3116): 🟡 Date range selector (3M/6M/12M, no custom range) · 🟢 Headline metrics · 🟡 Charts with labels and axes · 🟢 Period comparison · 🟡 Segment breakdown · 🟡 Last updated indicator ("As of" date) · 🟡 Loading and empty states.
**API Keys** (3160): 🟢 Key list · ❔ Generate key (name required?) · ❔ Copy key on creation (shown once?) · 🟢 Key permissions or scopes (read / write) · 🟢 Revoke key · 🔴 Documentation link.
**Audit Log** (3201): 🔴 Event list · 🔴 Actor identification · 🔴 Event type · 🔴 Affected resource · 🔴 Date range filter · 🔴 Search and filter · 🔴 Export. The events are written by the server; there is no screen.
**Billing** (3241): ⚪ all seven; no payments yet. Returns when the product is sold.
**Chat** (3285): 🟢 Message thread · 🟢 Message input · 🟡 Sender identification · 🟡 Timestamps · ⚪ Read receipts · ⚪ File and media sharing · ⚪ Reactions. (The assistant.)
**Checkout** (3327): ⚪ all seven.
**Comments** (3371): ⚪ all eight.
**Dashboard** (3408): 🟡 Welcome state (a date, nothing on what changed since the last visit) · 🟢 Key metrics · 🟢 Recent activity · 🟡 Needs attention (present but ranked equally with notices) · 🟢 Quick actions · 🟢 Empty state (getting-started list) · 🟢 Layout control.
**Data Table** (3452): 🔴 Sortable columns · 🔴 Column visibility and order · 🟡 Row selection and bulk actions · 🔴 Row actions on hover · 🟡 Search and filter · 🟡 Pagination · 🔴 Frozen columns · 🟡 Export action · 🟡 Empty and loading states.
**Empty State** (3510): 🟢 Illustration or icon · 🟢 Clear heading · 🟢 Supporting description · 🟡 Primary action · 🟡 Zero state vs. no-results state · 🟡 Error state variant.
**Feed** (3551) (insights and alerts): 🟢 Feed item preview · ⚪ Author · 🟡 Timestamps · ⚪ Engagement actions · ⚪ New content indicator · 🟡 Filtering · ⚪ Pagination or infinite scroll · 🟡 Empty state.
**Help Center** (3604): 🔴 all seven items.
**Integrations** (3648): 🟡 Catalogue (import formats are listed) · ⚪ the other six.
**Kanban board** (3690): ⚪ all seven (the Board is a free canvas).
**Login** (3734): 🟢 Email and password fields · 🟢 Show/hide password toggle · 🔴 Forgot password · 🔴 Remember me · 🟢 SSO or social login (passkeys; optional provider) · 🟢 Sign up link · 🟢 Error messages.
**Maintenance** (3770): 🟡 Clear status message ("Cannot reach the server") · ⚪ Estimated return time · ⚪ Status page link · 🔴 Contact or support link · ❔ Brand consistency. Becomes important when the app starts its own engine.
**Multi-step form** (3806): 🟡 Progress indicator · 🟡 Step heading and context · 🟢 Field grouping · 🟡 Step-level validation · 🟡 Back navigation · 🔴 Save and resume · 🟡 Final review step. (Import and the plan questionnaire each do some of this, differently.)
**Notification Settings** (3846): 🔴 Categories · ⚪ Channel selection (in-app only today; needed with Windows notifications) · ⚪ Frequency controls · 🔴 Global mute · ⚪ Save confirmation.
**Notifications** (3878): 🟢 Notification list · 🟡 Read and unread states (dismiss and snooze rather than read) · 🟢 Notification type · 🟡 Timestamp · 🟢 Actions · 🟢 Mark all as read · 🟢 Empty state.
**Onboarding** (3916): 🟢 Progress indicator · 🔴 Welcome message · 🟢 Account setup · 🔴 Product highlights · 🟢 First action prompt · 🟡 Completion confirmation.
**Pricing** (3955): ⚪ all seven.
**Public Profile** (3991): ⚪ all seven.
**Report View** (4029): 🟡 Report metadata · 🟡 Summary or key findings section · 🟢 Data visualisations · 🟡 Filter capabilities · 🟢 Export to PDF, CSV, or spreadsheet · ⚪ Table of contents.
**Search Results** (4066): 🟡 Search input · 🔴 Result count · 🟢 Result items · 🟢 Result type indicators · 🔴 Filters · 🟡 No results state · 🔴 Recent searches.
**Settings** (4106): 🟡 Structure · 🟢 Account details · 🟢 Security details · 🔴 Notification preferences · ⚪ Billing · 🟢 Additional preferences · 🟡 Danger zone.
**Single Item Detail** (4148): 🟢 Clear title or identifier · 🟡 Status indicator · 🟢 Key details section · 🟢 Edit action · 🟡 Related items or activity · 🟡 Breadcrumb or back navigation · 🟡 Destructive actions (delete sits beside Edit on property cards).
**Timeline / Gantt View** (4188): ⚪ all seven (the plan roadmap is a projection chart, not a schedule).
**User Management** (4230): 🟢 User list · 🟢 Invite user action · 🟢 Roles and permissions · 🟡 Pending invitation status · ⚪ Search and filter · 🟡 Remove or deactivate user.
**Version History** (4267): ⚪ all six.

### 4.4 Not yet covered

Mobile app (25 checklists, lines 1993–2996) belong to the phone and tablet phase. Website (27, lines 4302–5531): Login, Sign up, 404, Privacy, Security, Status and Footer apply to the app's own entry screens and will be audited with them.

## 5. What this audit could not tell

- Whether first-time people understand the navigation (finding 7) needs a tree test, five people is enough.
- Screen-reader behaviour needs a person with NVDA or VoiceOver.
- 200 % zoom and high-contrast mode were not exercised.
- The mobile checklists are untouched.

## 6. Changed since this audit (Phase 1 and the first colour fix, deployed 2026-10-17)

Measured again on the same demo household with the same script:

| Measure | Before | After |
|---|---|---|
| Text under 12 px | 524 | **0** |
| Font sizes in use | 11 | 8 (12, 14, 16, 18, 20, 24, 36, 48; 18 and 36 are left to retire) |
| Radii | 4, 10, 12, pill | 4, 8, 12, pill (the stray 10 is gone) |
| Sideways scroll at 390 px | Properties | none |
| Heading jumps | 3 screens | 0 (account titles were third-level under the page title) |
| Native checkboxes | 13 px | 20 px; the shared checkbox 24 px |

Rows that changed: Typography / Minimum readable size 🔴 → 🟢; Typography / Type scale 🔴 → 🟡 and Semantic text styles 🔴 → 🟡 (tokens defined, classes not yet moved onto them); Spacing / Semantic spacing tokens 🔴 → 🟡 (defined, not yet adopted); Tokens / Three-tier 🔴 → 🟡; Checkbox / Style 🟡 (one size now); Skeleton and Empty State heading levels; Table / Spacing unchanged. Finding 4 is partly closed, finding 8 closed, finding 9 closed in its heading half. Finding 1 (red for ordinary spending) is closed for amounts and the cash-flow chart; the dashboard bars and money lists now show only money in in green and spending in ink.

New guard: `apps/web/e2e/design.spec.ts` checks every screen, phone and desktop, light and dark, for sideways scroll, text under 12 px, heading order, unlabelled fields and tap targets under 24 px. It found three more defects the first time it ran on real data (a 20 px payee link, a 23 px-wide link on a three-letter payee, and chip buttons on the import screen), all fixed. The Board canvas is exempt from the target-size rule because the person zooms it.

Still open and measured: on a phone, segmented controls (7 / 30 / 60 days; 3M / 6M / 12M) are 32–40 px and list rows 36 px against the 44 px touch guidance (Phase 7); 2 px, 6 px and 10 px spacing is still used 2,700 times and moves onto the scale as components are rebuilt in Phases 2 to 5.

## 7. Update after the design-copy review (2026-10-17)

The owner approved merging the design copy and requested the following changes. They override the older colour preference in §2: income is green and ordinary expense amounts/bars are red, with signed values and their direction still explicit. The remaining roadmap is not implied to be complete by these screen-level changes.

| Area | Status now | Still to implement / verify |
|---|---|---|
| Search and quick actions | Done: action launcher removed from the top bar; focusing the global search opens common actions and typing continues to show grouped live results. | Add saved/recent search history and result counts. |
| Assistant entry and shortcut | Done: top-bar assistant button opens a right drawer; Ctrl+Shift+A toggles it. Ctrl+K focuses search; Ctrl+Shift+K opens the searchable action palette; Ctrl+N adds a transaction; Ctrl+I opens Import; Ctrl+Alt+I opens scan. | Document all shortcuts in an in-app help/shortcuts view; user-configurable bindings are not implemented. |
| Assistant experience | Done: full-height, full-width ChatGPT-style conversation with centered messages, a fixed composer, notes at top-right, and earlier chats inside Notes; drawer version uses the available side height. | Voice, attachments, and formal screen-reader testing remain open. |
| Settings navigation | Done: on-page settings sidebar and section anchors. | Notification preferences and audit-log screen remain open per §4.3. |
| Money colours and chart palette | Done: positive values green, expenses red, sankey flow is coloured rather than grey, and long-tail chart category uses a chart token. | Complete chart system / ECharts replacement, keyboard point navigation, export, and table views remain in Phase 3. |
| Background | Done: default light surface is a lighter warm paper; other selected themes retain their own palettes. | Contrast and theme screenshots should be checked after rollout. |
| Import entry | Partial: Import now offers statement/data import, OCR scan/photo, and document storage as one starting point; Scan is removed from primary navigation. | A universal parser for arbitrary Word files is not implemented. Word/PDF/image files can be stored as documents; scan/OCR supports its existing image/PDF flow, not every file type as structured financial data. |
| Properties | Done: cards size to their content; value history is labelled, dated, marked and softly filled instead of appearing as an unexplained line. | More independent design review with varied property counts and long names remains useful. |
| Whole-product roadmap | Phase 0 complete; Phase 1 foundations largely complete; parts of Phases 2, 4, 5 and 6 updated by this request. | Phase 2 shared components/empty states; Phase 3 chart system; remaining Phase 4 navigation/dashboard research; Phase 5 full transaction-table controls; broad Phase 6 screen work; Phase 7 tablet/phone audit; and the separate installer Track B remain. See `DESIGN-DIRECTION-AND-PLAN.md` for acceptance criteria. |

Verification for this update: TypeScript check and production web bundle pass. The project rendered-design audit captured all 144 screen/theme/viewport combinations on the synthetic demo household. It found Settings phone overflow, which was fixed by constraining the settings rail to the content width; its transaction form warning is the hidden native select mirror used by the accessible Radix control, and the rendered control has an explicit accessible name. A focused browser smoke passes against the rebuilt isolated 3300 copy. The repository-wide Playwright design suite could not complete against the older E2E API image, which lacks routes in the current source. No screen-reader or 200% zoom user test is claimed.

## 8. Follow-up UI and navigation update (2026-10-17)

| Area | Status now | Still to implement / verify |
|---|---|---|
| Settings sections | Done: only the selected section is rendered; the settings rail has a 1 px right divider and shorter desktop rows; Appearance and Privacy & AI are direct destinations. | Verify on narrow screens and with browser back/forward after deployment. |
| Shortcut management | Done: searchable shortcut list; record, clear, conflict prevention and reset; bindings are saved in local browser storage. Includes the sidebar toggle, page routes and the common actions. | Per-browser only by design; no sync across devices. |
| Sidebar and collapse control | Done: nav hover uses a green glowing label with no underline or hover fill; group headings are not given the green hover treatment; scrollbar is visually hidden; collapsed icons use full-width centered links. Collapse is icon-only at the left of the top bar and has an editable Ctrl+B default. | Keyboard and contrast review with assistive tech remains open. |
| Global search | Done: adds deep links to settings sections and dashboard cards/numbers; existing transaction/account/amount search remains. Choosing a hidden dashboard card reveals it and scrolls it into view. | Verify that preference update and deep-link behavior remain correct after deployment. |
| Sankey | Done: distinct category palette and value plus share of the monthly source for each flow. Account balances use the existing red/green signed-money treatment. | Review with high category counts and long category names after live render. |
| Insights | Done: signal cards distinguish severity, explain the observation and show supporting evidence; dashboard insight rows no longer repeat “Based on”. | Validate copy quality against more varied real households. |
| Assistant composer and history | Done: shorter, responsive pill composer; plus uploads accepted files to the local Documents area, waveform control and arrow-only send. Full-page Assistant has a plain new-chat action and a transparent previous-chat rail opened with a panel icon; the notes/banner strip is removed. Compact drawer shows only the new-chat plus icon and close icon, and uses a card surface like the other sidebars. | Voice input is intentionally disabled pending configuration. The assistant conversation API cannot analyze uploaded files yet; the upload confirms it is stored in Documents. |

Verification for this follow-up: web TypeScript check, focused Biome lint and production Vite build pass on the source checkout. The design copy is updated separately and will be rebuilt on port 3300. No claim is made yet for browser-level interaction or screen-reader verification of this follow-up.

## 9. Navigation and assistant visual refinement (2026-10-17)

The owner requested removal of the sidebar underline, thinner settings divider, a navbar collapse control, a visually hidden main-nav scrollbar, centered collapsed icons, and a more compact assistant surface. Implemented in the isolated design copy: main and settings navigation items now glow green at the label on hover (headers do not); the 1 px settings rule and 32 px desktop row heights reduce the rail's visual weight; collapse moved into the top bar; and the main-nav scrollbar is hidden without disabling scrolling. The full Assistant page no longer has its title/description/Notes banner; it now has a previous-chat panel toggle and plain New chat action. The compact drawer has a card background and plus/close icon controls; its composer has smaller desktop controls while keeping 44 px touch targets on narrow screens.

Verification for this refinement: focused Biome lint and TypeScript checks passed; Docker rebuilt the production UI and API images, and 3300 serves the login page and generated CSS (including the green hover and hidden-scrollbar rules). All services reached healthy status. Authenticated interaction and assistive-technology testing are not claimed.

## 10. Import navigation, greeting, and legacy Excel support (2026-10-17)

Import is now in the Money section immediately after Transactions. The dashboard header greets the signed-in person by first name and puts Import statement at the far right of its action row. The statement and staged import parsers now read legacy BIFF `.xls`, modern `.xlsx`, and HTML tables commonly emitted by banks with an `.xls` filename. Spreadsheet row and column caps remain enforced; statement review, balance checks, and duplicate safeguards are not bypassed. Calendar dates from spreadsheets are formatted from local date fields to avoid timezone-induced day shifts.

Verification: both synthetic BIFF `.xls` and HTML-table `.xls` parser tests pass. Docker API and web typechecks/production builds pass; the isolated 3300 API is healthy and `/login` returns 200. Port 3200 also still returns 200 and was not rebuilt. A full authenticated upload/reconciliation against a real bank statement has not been performed.

