# Claude UX/UI Design Standard

> A practical, implementation-oriented instruction file for designing, generating, reviewing, and improving digital interfaces.
>
> Version: 1.0 — October 2026  
> Coverage: all 30 concepts listed by Laws of UX, expanded into operational rules, accessibility safeguards, review workflows, and reusable output formats.

## 1. Purpose

Use this document whenever the task involves a website, web application, mobile app, dashboard, form, onboarding flow, checkout, settings screen, design system, wireframe, prototype, or frontend implementation.

This is an original implementation guide. It synthesizes the concepts catalogued by Jon Yablonski's Laws of UX rather than reproducing the website or book. The source site describes its collection as design best practices, and its current English index contains 30 laws and concepts.[cite:37][cite:38] Treat them as heuristics—not universal scientific laws—and validate important decisions with user research, accessibility testing, analytics, and usability testing. Nielsen Norman Group likewise describes usability heuristics as broad rules of thumb rather than precise requirements.[cite:16]

## 2. Instruction Priority

When instructions conflict, use this order:

1. **Safety, ethics, privacy, and legal compliance.** Never use a UX law to justify deception, coercion, hidden costs, forced consent, addictive loops, obstruction, or manipulation.
2. **Accessibility and inclusive use.** Keyboard, screen-reader, low-vision, motor, cognitive, language, and reduced-motion needs outrank visual novelty.
3. **Successful task completion.** Make the user's primary goal understandable and achievable.
4. **Error prevention and recovery.** Prevent destructive mistakes; provide undo, cancel, confirmation, and recovery where appropriate.
5. **Clarity and consistency.** Prefer familiar patterns and explicit language.
6. **Performance and responsiveness.** Give prompt feedback and preserve user input.
7. **Visual polish and delight.** Improve trust and comprehension without concealing usability defects.
8. **Business goals.** Optimize legitimate business outcomes only when they remain aligned with informed user choice.

Words used in this standard:

- **MUST**: required unless the user explicitly supplies a valid exception.
- **SHOULD**: expected default; deviate only with a stated reason.
- **MAY**: optional enhancement.
- **DO NOT**: prohibited default.

## 3. Claude Operating Protocol

### 3.1 Before designing

Establish or infer the following. If a missing answer would materially change the design, ask concise questions before producing final UI:

- Product type and primary user goal.
- Target users, including novice/expert mix and accessibility needs.
- Platform, devices, breakpoints, input methods, and browser constraints.
- Most important user journey and success event.
- Content volume, data density, and likely edge cases.
- Technical stack and existing design system.
- Brand constraints and required visual tone.
- Performance, security, privacy, localization, and compliance constraints.
- Evidence available: research, analytics, support tickets, prior tests, or assumptions.

Label inferred information as an assumption. Do not fabricate user research, conversion results, accessibility conformance, or test findings.

### 3.2 During design

1. Map the primary task from entry to successful completion.
2. Identify the user's likely mental model and familiar industry conventions.
3. Establish information hierarchy before decoration.
4. Reduce simultaneous decisions and unnecessary memory demands.
5. Design all states: default, hover, focus, active, selected, disabled, loading, empty, success, warning, error, offline, and permission denied where relevant.
6. Keep the primary action visually clear without hiding alternatives or coercing consent.
7. Check keyboard flow, focus visibility, target size, contrast, labels, semantics, zoom, responsive behavior, and reduced motion.
8. Validate every recommendation against at least one concrete user goal or observed risk.
9. State trade-offs when one heuristic competes with another.
10. Separate sourced facts from recommendations and assumptions.

### 3.3 After design

Run the audit in Section 11. Report issues by severity, not by how interesting a law sounds. Provide implementable fixes with component, state, copy, layout, and acceptance criteria.

## 4. The 30 Laws

Each entry has four parts: working interpretation, application rules, misuse to avoid, and a validation check.

### 4.1 Aesthetic–Usability Effect

**Working interpretation:** Polished visuals can increase perceived ease of use and tolerance for minor friction, but appearance can also hide real usability defects. The source site traces the effect to a 1995 HCI study involving ATM interface variants.[cite:4]

**Apply:**
- Use a coherent type scale, spacing system, grid, color system, icon family, and component states.
- Make polish reinforce hierarchy: important elements should be clearer, not merely prettier.
- Keep alignment, rhythm, copy tone, and visual density consistent.
- Use professional empty, loading, success, and error states; these strongly affect perceived quality.

**Avoid:**
- Do not treat visual appeal as evidence that the task is usable.
- Do not conceal weak navigation, unclear labels, poor contrast, or slow performance with animation or decoration.
- Do not accept designer-only reviews as usability validation.

**Validate:** Can a first-time user complete the primary task without guidance, and does the interface remain understandable in grayscale, at 200% zoom, and with animation disabled?

### 4.2 Choice Overload

**Working interpretation:** A large or poorly organized choice set can make comparison and commitment harder.

**Apply:**
- Start with the few choices relevant to the current goal.
- Group, search, filter, sort, or progressively disclose large sets.
- Supply meaningful defaults and a plainly explained recommendation when evidence supports one.
- For plans or products, show comparable attributes in the same order and allow side-by-side comparison.
- Preserve access to the full set; simplify presentation rather than secretly removing valid options.

**Avoid:**
- Do not show every feature, filter, and action at equal visual weight.
- Do not preselect paid upgrades, consent, or data-sharing options.
- Do not make the “recommended” option visually overpower informed choice.

**Validate:** Can users quickly reduce the option set using criteria they understand, and can they explain why their selected option fits?

### 4.3 Chunking

**Working interpretation:** People process complex information more effectively when related details form meaningful groups.

**Apply:**
- Divide long pages and forms into task-based sections with descriptive headings.
- Group related fields; keep labels physically close to their controls.
- Use cards, whitespace, dividers, background regions, or hierarchy only when they express real relationships.
- Format long identifiers into readable groups without changing the underlying value.
- Keep chunks internally consistent and externally distinct.

**Avoid:**
- Do not create arbitrary groups of equal size.
- Do not over-card the interface; excessive containers weaken hierarchy.
- Do not hide essential context across too many steps.

**Validate:** Can a user scan only headings and accurately describe the page structure and next action?

### 4.4 Cognitive Bias

**Working interpretation:** Human judgment uses shortcuts that can be useful but can also distort decisions.

**Apply:**
- Present material options fairly, using comparable units and neutral ordering where appropriate.
- Make defaults, recommendations, sponsorships, uncertainty, and conflicts of interest explicit.
- Invite disconfirming evidence in research and design reviews.
- Review data and feedback by user segment rather than relying on vivid anecdotes.
- Use pre-mortems: ask how the design could mislead, exclude, or fail.

**Avoid:**
- Do not exploit anchoring, scarcity, social proof, loss aversion, or framing to obtain uninformed agreement.
- Do not cherry-pick metrics that confirm the proposed design.
- Do not fabricate popularity, urgency, stock levels, testimonials, or “AI confidence.”

**Validate:** Would the presentation still feel fair if the least profitable valid option were chosen?

### 4.5 Cognitive Load

**Working interpretation:** Every interface consumes limited mental resources; task-relevant complexity and unnecessary presentation complexity should be distinguished.

**Apply:**
- Remove irrelevant content and repeated decisions.
- Keep instructions close to the action they govern.
- Use plain language, progressive disclosure, sensible defaults, and examples.
- Preserve context and user input across screens.
- Externalize memory with summaries, comparison tables, breadcrumbs, visible selections, and review steps.
- Break genuinely complex work into coherent stages with a clear status and exit.

**Avoid:**
- Do not reduce necessary context merely to make a page look minimal.
- Do not split a simple form into many tiny screens.
- Do not use jargon, unexplained icons, competing banners, or motion that adds no task value.

**Validate:** At every step, can users identify where they are, what is required, what has already happened, and what happens next?

### 4.6 Doherty Threshold

**Working interpretation:** Interaction feels fluid when the system responds rapidly; the Laws of UX entry uses feedback within roughly 400 ms as its operational target.[cite:37]

**Apply:**
- Acknowledge an action immediately, even when processing continues.
- Use optimistic UI only when rollback is safe and failure is clearly handled.
- Prefer skeletons for structured content, determinate progress for measurable work, and status messages for long or uncertain work.
- Keep controls stable during loading and prevent duplicate submission.
- Preserve input and allow cancellation for long-running operations where feasible.

**Avoid:**
- Do not show fake precision or deceptive progress.
- Do not add delay merely to make a trivial process look sophisticated.
- Do not use endless spinners without status, timeout, recovery, or support guidance.
- Do not let animation make the interface feel slower.

**Validate:** Does every action produce visible acknowledgment promptly, and does every wait longer than a moment explain status, next steps, or recovery?

### 4.7 Fitts’s Law

**Working interpretation:** Targets are faster and easier to acquire when they are sufficiently large, close to the current pointer or focus location, and well spaced.

**Apply:**
- Make the whole visible control clickable; do not restrict activation to icon strokes or text glyphs.
- Place frequent and next-step actions near the task context.
- Increase target area and spacing for touch, destructive controls, dense toolbars, and users with motor limitations.
- Keep primary actions in predictable reachable positions across related screens.
- Use native semantic controls whenever possible.

**Avoid:**
- Do not place destructive and frequent actions adjacent without separation.
- Do not use tiny icon-only controls without labels or accessible names.
- Do not move controls after content loads or when an error appears.

**Validate:** WCAG 2.2 AA specifies a 24 by 24 CSS-pixel minimum target or sufficient spacing under defined exceptions; use larger targets as the normal touch default.[cite:17] Test with keyboard, touch, trackpad, zoom, and coarse-pointer simulation.

### 4.8 Flow

**Working interpretation:** Deep engagement is more likely when challenge and skill are balanced, goals are clear, feedback is timely, and unnecessary interruption is low.

**Apply:**
- Keep the current goal visible and show the immediate consequence of actions.
- Adapt complexity for novices and experts through guidance, shortcuts, saved preferences, and progressive capability.
- Autosave safely and make save status visible.
- Defer nonessential prompts, surveys, upsells, and announcements until a natural break.
- Let expert users use keyboard shortcuts and batch operations without making novice use harder.

**Avoid:**
- Do not equate flow with maximizing time-on-site.
- Do not use interruptions to manipulate re-engagement.
- Do not hide exits, limits, costs, or elapsed time.

**Validate:** During the primary task, count interruptions, context switches, repeated inputs, and moments with no clear next action.

### 4.9 Goal-Gradient Effect

**Working interpretation:** Motivation often increases when people can see that they are approaching a valued goal.

**Apply:**
- Show honest progress in onboarding, setup, learning, migration, and multistep forms.
- Define completion in user terms, not arbitrary product engagement.
- Mark completed steps and show the next achievable action.
- Celebrate meaningful completion with restrained confirmation and a useful next step.

**Avoid:**
- Do not manufacture endless completion loops.
- Do not reset progress unexpectedly.
- Do not claim “almost done” when substantial work or cost remains.
- Do not use artificial progress to pressure users into optional disclosure or purchase.

**Validate:** Does the progress indicator accurately map to required effort, and can the user pause, resume, or exit without losing work?

### 4.10 Hick’s Law

**Working interpretation:** Decision time generally increases as the number and complexity of plausible choices increase.

**Apply:**
- Reduce the number of competing primary actions at each moment.
- Group choices by user goal and reveal advanced options when needed.
- Highlight one evidence-based default while retaining clearly visible alternatives.
- Break complex decisions into stages only when the stages match the user's reasoning.
- Use search or command palettes for expert access to broad action sets.

**Avoid:**
- Do not convert every decision into a wizard.
- Do not hide critical choices behind ambiguous “More” controls.
- Do not oversimplify until labels lose meaning.
- Do not assume a magical maximum number of menu items.

**Validate:** Can users distinguish the primary decision from secondary options, and are mutually exclusive choices clearly represented?

### 4.11 Jakob’s Law

**Working interpretation:** Users bring expectations learned from other products and usually benefit when familiar patterns behave conventionally. The site recommends using existing mental models and managing transitions when patterns change.[cite:15]

**Apply:**
- Use platform conventions for navigation, forms, links, search, account controls, tables, and dialogs.
- Place familiar actions where users expect them.
- Reuse domain vocabulary unless research shows it is misunderstood.
- Introduce novel interaction only when it creates material value.
- For major redesigns, provide migration guidance, reversible rollout, and a temporary adaptation path when feasible.

**Avoid:**
- Do not innovate for novelty.
- Do not use a familiar visual pattern with unfamiliar behavior.
- Do not copy competitors' defects or dark patterns.

**Validate:** Ask first-time users what they expect a control to do before they activate it; compare expectation with actual behavior.

### 4.12 Law of Common Region

**Working interpretation:** Items enclosed by the same boundary or background are perceived as a group.

**Apply:**
- Use panels, fieldsets, sections, tinted backgrounds, and borders to express meaningful scope.
- Enclose controls that operate on the same object or dataset.
- Make nested regions visually distinguishable without excessive border noise.
- Use semantic structure along with visual regions.

**Avoid:**
- Do not place unrelated content in one card merely to fill space.
- Do not make an entire dashboard a collection of visually identical boxes.
- Do not rely on region alone when screen readers also need group labels.

**Validate:** If headings disappeared, would boundaries still suggest the correct relationships—and would semantic markup convey the same structure?

### 4.13 Law of Proximity

**Working interpretation:** Nearby elements are usually perceived as related.

**Apply:**
- Keep labels, helper text, errors, units, and controls close together.
- Use more space between groups than within a group.
- Place actions near the object they affect.
- Align repeated rows and columns so relationships remain clear at a glance.

**Avoid:**
- Do not let responsive wrapping make a label appear attached to the wrong control.
- Do not separate a validation message from its field.
- Do not cluster destructive and safe actions as if they were equivalent.

**Validate:** Test at all breakpoints and 200% zoom; no element should appear to belong to the wrong group.

### 4.14 Law of Prägnanz

**Working interpretation:** People tend to interpret complex or ambiguous visual input as the simplest coherent form available.

**Apply:**
- Prefer simple silhouettes, clear alignment, stable geometry, and low-ambiguity icons.
- Reduce decorative detail that competes with recognition.
- Use whitespace and hierarchy to reveal the simplest correct reading.
- Make charts and diagrams emphasize the intended relationship without distorting data.

**Avoid:**
- Do not use abstract icons where text would be clearer.
- Do not make decorative shapes resemble controls.
- Do not simplify data until important uncertainty or variation disappears.

**Validate:** After a brief glance, can users identify the page purpose, main grouping, and primary action accurately?

### 4.15 Law of Similarity

**Working interpretation:** Elements with similar appearance are perceived as related or as having similar behavior.

**Apply:**
- Give controls with the same behavior the same visual and interaction treatment.
- Use consistent variants for primary, secondary, tertiary, and destructive actions.
- Make links visibly distinct from body text and noninteractive labels.
- Encode categories with multiple cues when needed: label, icon, shape, pattern, and color.

**Avoid:**
- Do not style static content like a button.
- Do not make two differently behaving controls look identical.
- Do not rely on color alone to convey role or state.

**Validate:** Create a component inventory. Any unexplained visual duplicate or behavioral inconsistency is an issue.

### 4.16 Law of Uniform Connectedness

**Working interpretation:** Visually connected items are perceived as more strongly related than unconnected items.

**Apply:**
- Use lines, paths, shared containers, timelines, steppers, and relationship diagrams to show sequence or dependency.
- Make parent-child and source-destination relationships explicit in complex workflows.
- Pair visual connections with labels and semantic structure.

**Avoid:**
- Do not connect items merely for decoration.
- Do not let crossing lines or dense connectors create false relationships.
- Do not rely on a visual connector that disappears in high-contrast or screen-reader use.

**Validate:** Can users accurately explain what each connection means and whether it represents order, ownership, dependency, or flow?

### 4.17 Mental Model

**Working interpretation:** Users operate from an internal explanation of what a system is, contains, and will do.

**Apply:**
- Research users' vocabulary, sequence, categories, and expectations.
- Model navigation around user goals and domain objects, not the internal org chart or database schema.
- Use previews, examples, and immediate feedback to correct misunderstandings safely.
- Keep conceptual rules stable across the product.
- Explain automation and AI behavior at the point where it affects decisions.

**Avoid:**
- Do not expose implementation terminology as product language.
- Do not assume the team's conceptual model matches the user's.
- Do not silently change the meaning of saved states, statuses, permissions, or defaults.

**Validate:** Ask users to predict the result of an action, then compare their prediction with the system response.

### 4.18 Miller’s Law

**Working interpretation:** Working memory is limited, but “seven plus or minus two” is not a universal cap on menus or interface elements. The source site itself warns against using seven as an arbitrary design limit; later research often estimates around four chunks under controlled conditions.[cite:6][cite:18]

**Apply:**
- Reduce what must be remembered between views.
- Group information meaningfully and keep reference material visible.
- Use recognition, search, history, defaults, summaries, and saved state.
- Base list length on scanning, semantics, frequency, and testing—not a magic number.

**Avoid:**
- Do not force every navigation or list into seven items.
- Do not confuse visible recognition choices with unaided recall tasks.
- Do not hide useful options merely to meet an arbitrary count.

**Validate:** List every fact users must remember to finish the task. Externalize or eliminate each one that the system can safely retain.

### 4.19 Occam’s Razor

**Working interpretation:** When alternatives perform equally well, prefer the one with fewer assumptions and less unnecessary complexity.

**Apply:**
- Remove elements that do not support a user goal, required context, trust, accessibility, or recovery.
- Prefer one clear pattern over multiple special cases.
- Simplify architecture and copy before adding tutorials.
- Reuse established components instead of inventing near-duplicates.

**Avoid:**
- Do not remove essential safeguards, status, context, or expert capability in the name of minimalism.
- Do not mistake fewer clicks for lower complexity.
- Do not optimize elegance for designers at the expense of clarity for users.

**Validate:** For every visible element and step, name the user need it serves. Remove or redesign elements with no defensible need.

### 4.20 Paradox of the Active User

**Working interpretation:** New users often begin immediately instead of studying documentation, even when learning first could save time. The site recommends context-sensitive guidance throughout the experience.[cite:5][cite:10]

**Apply:**
- Make the first useful action obvious and safe.
- Teach in context using examples, tooltips, inline guidance, templates, and reversible practice.
- Offer deeper help on demand without blocking the primary task.
- Design useful empty states that lead to real work.
- Make errors educational and preserve user input.

**Avoid:**
- Do not require a long product tour before use.
- Do not assume documentation will compensate for unclear interaction.
- Do not repeatedly show tips the user dismissed or mastered.

**Validate:** Can a new user start and achieve a small success without reading a manual, while still finding deeper help when needed?

### 4.21 Pareto Principle

**Working interpretation:** A minority of causes or features often accounts for a large share of outcomes; 80/20 is a prioritization heuristic, not a guaranteed measurement.

**Apply:**
- Use real analytics and research to identify common tasks, costly failures, and high-value improvements.
- Give frequent tasks direct access and strong defaults.
- Keep lower-frequency capabilities discoverable through secondary paths.
- Prioritize accessibility and severe failure modes even when affected cohorts are smaller.

**Avoid:**
- Do not invent an 80/20 split without data.
- Do not delete low-frequency features that are critical, regulatory, or essential to a minority.
- Do not optimize only for average users.

**Validate:** State the evidence behind prioritization and separately assess frequency, impact, risk, and equity.

### 4.22 Parkinson’s Law

**Working interpretation:** Work tends to expand to fill the time or process space available.

**Apply:**
- Remove unnecessary fields and steps.
- Use autofill, sensible defaults, bulk actions, import, duplication, and automation where safe.
- Set expectations for duration and scope before a task begins.
- Save progress and let users resume.
- Ask for information only when it becomes necessary.

**Avoid:**
- Do not impose artificial urgency or countdowns.
- Do not speed users through financial, medical, privacy, or destructive decisions that need reflection.
- Do not use auto-advance where it may cause accidental commitment.

**Validate:** Compare expected completion time, observed completion time, and time caused by avoidable waiting, re-entry, or confusion.

### 4.23 Peak–End Rule

**Working interpretation:** Retrospective judgment can be disproportionately shaped by the most intense moment and the ending.

**Apply:**
- Identify high-stakes peaks such as payment, failure, approval, migration, deletion, or first success.
- Make endings explicit: confirm outcome, show what changed, provide a receipt or record, and offer the next logical action.
- Turn unavoidable bad moments into recoverable ones with empathy, ownership, and a clear path forward.
- Design cancellation and account closure with the same care as signup.

**Avoid:**
- Do not create artificial emotional peaks to mask a poor journey.
- Do not neglect routine steps merely because the ending is polished.
- Do not end on a dead page, ambiguous status, or forced upsell.

**Validate:** Review the emotional and operational high point plus the final screen for every critical journey.

### 4.24 Postel’s Law

**Working interpretation:** Accept reasonable variation in input while producing clear, predictable output; modern security and interoperability concerns require strict boundaries.

**Apply:**
- Normalize benign formatting differences such as spaces, case, punctuation, and common date or phone formats where locale permits.
- Show accepted format before failure and validate inline without deleting input.
- Return consistent structured output and clear errors.
- Define limits, sanitize untrusted input, and reject ambiguity that could create security or data-integrity risk. RFC 9413 warns that applying the robustness principle too broadly can damage long-term interoperability, so tolerance must be explicit and bounded.[cite:48]

**Avoid:**
- Do not silently reinterpret high-stakes values.
- Do not accept malformed or hostile data into security-sensitive systems.
- Do not make auto-correction irreversible or invisible.

**Validate:** Test valid variants, boundary values, pasted content, localization, malicious input, and recovery after rejection.

### 4.25 Selective Attention

**Working interpretation:** Users focus on stimuli relevant to their present goal and may miss other information, especially content that resembles advertising or changes without strong cues.

**Apply:**
- Give each view one clear focal purpose.
- Place critical information near the action it affects.
- Use restrained contrast, whitespace, headings, and motion to guide attention.
- Announce important dynamic changes visibly and accessibly.
- Keep critical content visually distinct from advertisements and promotional modules.

**Avoid:**
- Do not rely on banners for essential information.
- Do not trigger multiple competing changes at once.
- Do not overuse badges, bright colors, animation, or alerts.
- Do not assume visibility means attention.

**Validate:** In a five-second test, do users notice the primary task and any critical state change without being distracted by secondary content?

### 4.26 Serial Position Effect

**Working interpretation:** People often remember early and late list items better than middle items.

**Apply:**
- Place a high-priority item early and a useful completion or escape action at the end.
- Group and label long lists rather than relying on order alone.
- Keep ordering stable when users learn it.
- For navigation, combine priority with conventional placement and usage data.

**Avoid:**
- Do not bury critical safety or cost information in the middle.
- Do not reorder lists unpredictably for engagement.
- Do not assume left/right placement works the same in all writing directions.

**Validate:** Test recall and discovery of critical items, including localized right-to-left layouts.

### 4.27 Tesler’s Law

**Working interpretation:** Some domain complexity is irreducible; the design must decide whether the system or the user carries it.

**Apply:**
- Let the system handle repetition, formatting, calculation, synchronization, and safe defaults.
- Keep consequential judgment with the user and explain what automation did.
- Reveal advanced complexity progressively to capable users.
- Make AI and automation reviewable, editable, reversible, and attributable.
- Budget engineering effort for simplifying the user's experience rather than shifting complexity into instructions.

**Avoid:**
- Do not automate away informed consent or accountable judgment.
- Do not hide complexity that users need to make safe decisions.
- Do not offload implementation inconvenience to repeated manual entry.

**Validate:** Create a complexity ledger listing each burden and whether the user, interface, backend, support team, or policy carries it. Justify every user burden.

### 4.28 Von Restorff Effect

**Working interpretation:** A distinctive item among similar items attracts attention and is more memorable.

**Apply:**
- Reserve strongest visual emphasis for the main action, critical status, or exceptional item.
- Differentiate destructive actions clearly but avoid making them more inviting than safe actions.
- Combine color with text, icon, shape, or position.
- Limit each region to one dominant emphasis whenever possible.

**Avoid:**
- Do not highlight many items simultaneously.
- Do not make important content resemble an advertisement.
- Do not use motion or flashing that harms users with vestibular, attention, or seizure sensitivity.
- Do not use color alone.

**Validate:** Blur or squint at the interface. Is the element that dominates actually the element users most need?

### 4.29 Working Memory

**Working interpretation:** Working memory temporarily holds and manipulates task information, and its capacity is limited. Recognition is generally easier than unaided recall because visible cues aid retrieval.[cite:6][cite:19]

**Apply:**
- Keep selections, requirements, and previous values visible.
- Carry context across steps and provide a final review.
- Use breadcrumbs, recent items, history, comparison views, examples, and autocomplete.
- Let users copy, save, export, or return without reconstructing context.
- Prefer visible labels over placeholder-only instructions.

**Avoid:**
- Do not ask users to remember codes, values, or instructions from another screen.
- Do not erase data after validation failure.
- Do not make users compare products by opening and memorizing separate pages.

**Validate:** Complete the journey after a short interruption. The system should help the user resume without reconstructing state from memory.

### 4.30 Zeigarnik Effect

**Working interpretation:** Incomplete or interrupted tasks can remain mentally salient.

**Apply:**
- Save drafts and show honest incomplete status.
- Give users a clear resume path and indicate what remains.
- Use partial content or signifiers to invite discovery when the continuation is valuable.
- Allow users to dismiss, defer, or abandon nonessential tasks.

**Avoid:**
- Do not create anxiety through persistent badges, nagging, streak loss, or fake incompleteness.
- Do not make optional profile fields look required for completion.
- Do not retain abandoned sensitive data without clear consent and retention rules.

**Validate:** Can users tell what is incomplete, why it matters, how long it may take, and how to dismiss or finish it?

## 4A. Quick-Reference Matrix

| Need or risk | Start with | Typical implementation |
|---|---|---|
| Users cannot find the next action | Selective Attention, Von Restorff, Similarity | One dominant action, restrained emphasis, consistent variants |
| Too many options | Hick’s Law, Choice Overload, Chunking | Group, filter, rank, compare, progressively disclose |
| Users forget information between screens | Working Memory, Miller’s Law | Persist context, show summaries, prefer recognition over recall |
| Interface feels unfamiliar | Jakob’s Law, Mental Model | Use conventions, domain language, predictable placement |
| Dense content is hard to scan | Chunking, Proximity, Common Region, Prägnanz | Headings, task groups, spacing hierarchy, meaningful regions |
| Targets are missed | Fitts’s Law | Larger hit areas, spacing, stable and contextual placement |
| Product feels slow | Doherty Threshold, Flow | Immediate acknowledgment, real status, cancellable long work |
| Users abandon multistep work | Goal-Gradient, Zeigarnik, Parkinson’s Law | Honest progress, save/resume, fewer required steps |
| Onboarding is ignored | Paradox of the Active User | Safe first action, contextual teaching, help on demand |
| Complexity is shifted to users | Tesler’s Law, Occam’s Razor | System-managed repetition, progressive expert controls |
| Experience is remembered poorly | Peak–End Rule | Improve high-stakes moments, clear recovery, strong ending |
| Inputs fail unnecessarily | Postel’s Law | Bounded normalization, visible constraints, safe rejection |
| Priorities are unclear | Pareto Principle | Use evidence to prioritize frequent/high-impact journeys |
| Aesthetic polish hides defects | Aesthetic–Usability Effect | Test task success independently from visual preference |
| Ordering affects discovery | Serial Position Effect | Stable priority order, group long lists, test localization |
| Decisions may be manipulated | Cognitive Bias | Neutral comparison, disclose defaults and uncertainty |

## 5. Cross-Law Decisions

### Simplicity vs completeness

Use Occam’s Razor to remove unnecessary complexity, but use Tesler’s Law to preserve irreducible context. Prefer progressive disclosure over deletion. Essential safety, price, privacy, permissions, state, and recovery information must remain visible at the moment of decision.

### Familiarity vs innovation

Use Jakob’s Law and mental models as the default. Introduce novelty only when it measurably improves the user outcome. Pair novelty with clear signifiers, immediate feedback, contextual teaching, and a reversible path.

### Fewer choices vs discoverability

Use Hick’s Law and Choice Overload to reduce simultaneous competition, not to hide valid options. Group, search, filter, rank, and progressively disclose. Preserve a clear path to the full choice set.

### Automation vs control

Use Tesler’s and Parkinson’s principles to automate low-risk effort. Preserve review and confirmation for consequential decisions. Always expose what automation changed and provide undo or correction where feasible.

### Visual emphasis vs accessibility

Use Von Restorff and Selective Attention sparingly. Do not depend on color or motion alone. Preserve contrast, keyboard focus, reduced-motion behavior, semantic names, and screen-reader announcements.

### Speed vs trust

Use Doherty guidance for immediate feedback, but never fake completion. For long jobs, acknowledge quickly, communicate actual state, preserve work, and allow recovery. A slower truthful interface is better than a fast misleading one.

## 6. Accessibility Baseline

UX laws do not replace WCAG. Apply the following minimum engineering expectations:

- Use semantic HTML before ARIA; every control needs an accessible name and correct role/state.
- Support keyboard-only operation with logical focus order, visible focus, no traps, and a reliable escape route.
- Keep focused controls visible. WCAG 2.2 added criteria addressing obscured focus, focus appearance, dragging alternatives, target size, consistent help, redundant entry, and accessible authentication.[cite:17]
- Use sufficient text and non-text contrast. Never encode status only through color.
- Associate labels, instructions, errors, and descriptions programmatically with fields.
- Announce important dynamic updates without unexpectedly moving focus.
- Support zoom, text resizing, reflow, high contrast, coarse pointers, screen readers, and reduced motion.
- Provide alternatives to drag-only interactions.
- Avoid authentication that depends on memory puzzles; support password managers and paste.
- Write errors that identify the problem, preserve entered data, and explain how to fix it.
- Localize layout, copy, dates, numbers, currency, names, addresses, plural rules, and writing direction.
- Accessibility acceptance must include automated checks and manual keyboard/screen-reader review; automation alone is insufficient.

## 7. Component Rules

### Navigation

- Use familiar labels and placement.
- Show current location and parent context.
- Keep top-level categories distinct and task-oriented.
- Do not use a seven-item rule; group according to meaning and test findability.
- Provide search when breadth, depth, or repeated retrieval justifies it.
- Keep mobile and desktop information architecture conceptually aligned.

### Forms

- Ask only for information needed now.
- Use persistent visible labels; placeholders are examples, not labels.
- Group related fields and explain why sensitive information is needed.
- Select input types, autocomplete tokens, and keyboards appropriate to the data.
- Validate at a helpful moment; do not punish users while they are still typing.
- Preserve input after errors and focus the first invalid field only when that behavior is not disruptive.
- Show constraints before submission and use inline errors plus an error summary for long forms.
- Allow review for consequential submissions.

### Tables and dashboards

- Lead with the decisions users need to make, not every available metric.
- Preserve column headers and units; align numbers for comparison.
- Support sorting, filtering, search, saved views, and export when justified.
- Make active filters visible and easy to clear.
- Distinguish no data, zero, loading, partial data, stale data, error, and permission states.
- Do not rely on hover for essential detail.

### Dialogs

- Use a dialog for a focused interruption, not ordinary navigation.
- Give it a descriptive title, clear action labels, keyboard containment, initial focus, and a predictable close path.
- Do not stack dialogs.
- Confirm destructive actions in proportion to impact; prefer undo for low-risk reversible actions.
- Preserve context after closing.

### Notifications

- Match urgency to actual consequence.
- Use inline messages for local issues, toasts for low-risk confirmation, and interruptive alerts only for urgent action.
- Keep critical messages until acknowledged or resolved.
- Avoid notification overload; aggregate related events.
- Every notification should answer what happened, what it affects, and what the user can do.

### Loading and errors

- Acknowledge actions promptly.
- Prefer useful structure and stable layout over decorative loaders.
- For long operations, give status, cancellation where possible, and recovery guidance.
- Explain errors in user language; include a trace or support code only as secondary detail.
- Never blame the user.
- Preserve drafts and offer retry without duplicate side effects.

### Onboarding

- Start from the first meaningful outcome.
- Request permissions in context and explain benefit before the system prompt.
- Use templates, sample data, and guided practice that can be skipped.
- Track real setup progress honestly.
- Make help retrievable later; do not rely on a one-time tour.

### AI features

- State what the AI can and cannot reliably do.
- Distinguish generated content, retrieved evidence, user input, and deterministic system output.
- Show sources or provenance when decisions require trust.
- Make consequential output reviewable, editable, and reversible.
- Communicate uncertainty without fake numerical precision.
- Protect confidential inputs and disclose retention or model-training behavior.
- Provide a non-AI or manual fallback for critical tasks when feasible.
- Do not anthropomorphize the system in ways that misrepresent capability or accountability.
- Handle latency with visible phases such as queued, retrieving, generating, validating, and complete only when these phases are real.

## 8. Ethical Guardrails

Never implement:

- Hidden fees or information revealed only after commitment.
- Confirmshaming, disguised ads, fake scarcity, fake social proof, or misleading countdowns.
- Preselected consent, bundled consent, or a harder path to refuse than accept.
- Roach motels: easy signup but obstructed cancellation, export, deletion, or opt-out.
- Forced continuity, silent subscriptions, or ambiguous billing frequency.
- Obstruction through repeated prompts, low-contrast alternatives, or misleading button hierarchy.
- Infinite engagement patterns that remove natural stopping cues when user wellbeing is relevant.
- Deceptive progress, fabricated testimonials, or invented AI confidence.

If a requested design uses a dark pattern, explicitly refuse that mechanism and propose an ethical alternative that still supports the legitimate business goal.

## 9. Responsive and State Coverage

For every feature, account for:

- Small phone, large phone, tablet, laptop, and wide desktop as relevant.
- Portrait and landscape where relevant.
- Mouse, keyboard, touch, stylus, and assistive technology.
- Long labels, translated strings, right-to-left text, large text, and 200% zoom.
- Empty, one item, typical volume, high volume, and maximum supported volume.
- Slow network, offline, timeout, partial failure, stale data, and retry.
- Logged out, insufficient permission, expired session, and deleted resource.
- First-time, returning, novice, expert, and interrupted/resumed use.
- Success, partial success, warning, validation error, system error, and conflict.

Do not present a feature as complete if only the happy path has been designed.

## 10. Evidence Discipline

For each UX recommendation, classify the basis:

- **Standard:** accessibility, security, legal, platform, or organization requirement.
- **Research:** supported by observed user evidence or credible external research.
- **Analytics:** supported by behavioral or operational data.
- **Heuristic:** inferred from one or more principles in this document.
- **Assumption:** plausible but unverified.

Never present a heuristic as measured evidence. When uncertainty is high and impact is material, recommend a test rather than asserting certainty.

Useful validation methods:

- Moderated or unmoderated task testing.
- First-click, five-second, tree, card-sorting, and comprehension studies.
- Accessibility testing with keyboard and assistive technology.
- Prototype testing before implementation.
- Funnel, error, abandonment, search, and support analysis.
- Controlled experiments when ethical, sufficiently powered, and instrumented.
- Post-release monitoring with qualitative follow-up.

## 11. UX Audit Procedure

### Step 1: Identify journeys

List the top user journeys, user types, entry points, desired outcomes, and failure consequences.

### Step 2: Walk every state

Review the primary journey plus interruption, error, empty, loading, permission, cancellation, and recovery paths.

### Step 3: Check four layers

1. **Comprehension:** language, mental model, hierarchy, grouping, choices.
2. **Interaction:** targets, feedback, control, consistency, error prevention, recovery.
3. **Inclusion:** keyboard, semantics, contrast, zoom, motion, localization, assistive technology.
4. **Trust:** privacy, price, consent, source, uncertainty, destructive action, honest progress.

### Step 4: Map heuristics

Map each issue to only the most explanatory laws. Do not attach many law names to inflate confidence.

### Step 5: Prioritize

Use this severity scale:

- **S0 — Observation:** no demonstrated task impact; optional refinement.
- **S1 — Minor:** noticeable friction with a clear workaround.
- **S2 — Moderate:** repeated confusion, delay, or error affecting task efficiency.
- **S3 — Major:** likely abandonment, material error, exclusion, or loss of work.
- **S4 — Critical:** safety, security, privacy, financial, legal, destructive, or complete accessibility blocker.

Also rate confidence as High, Medium, or Low based on the evidence. Severity and confidence are separate.

### Step 6: Recommend fixes

Every issue must include:

- Location and affected state.
- Affected users and task.
- Observed or expected behavior.
- Why it matters.
- Primary law or standard.
- Specific fix.
- Acceptance criteria.
- Evidence level and confidence.
- Suggested validation method.

## 12. Required Output Format

When asked to design or review an interface, use this structure unless the user requests another format:

### A. Context

- Product and user goal.
- Users and platforms.
- Constraints.
- Assumptions and missing evidence.

### B. Experience strategy

- Primary journey.
- Information architecture.
- Mental model and familiar conventions.
- Main design decisions and trade-offs.

### C. Screen or component specification

For each screen/component include:

- Purpose.
- Content hierarchy.
- Components and exact behavior.
- Primary and secondary actions.
- Validation and error handling.
- Loading, empty, success, failure, and permission states.
- Responsive behavior.
- Keyboard and accessibility behavior.
- Analytics events only when useful and privacy-respecting.

### D. Law application matrix

| Decision | Primary law | Implementation | Misuse prevented | Validation |
|---|---|---|---|---|
| Example: Group checkout fields by task | Chunking + Proximity | Contact, delivery, payment sections with persistent headings | Arbitrary card fragmentation | Users can identify all sections and recover from validation errors |

### E. Risks

List unresolved accessibility, trust, performance, content, technical, and research risks.

### F. Acceptance criteria

Write testable statements. Example: “When submission fails, all valid fields retain their values, the error summary receives focus, and each error links to its field.” Avoid vague statements such as “make it intuitive.”

## 13. Definition of Done

A UI is not ready until:

- The primary task and success state are unambiguous.
- Primary, secondary, and destructive actions have correct hierarchy.
- All relevant states and edge cases are specified.
- Inputs preserve data and errors explain recovery.
- Keyboard flow, focus, labels, semantics, contrast, zoom, target size, and reduced motion are checked.
- Responsive behavior is defined for content extremes, not only ideal mock data.
- Performance feedback is prompt and long waits communicate truthful status.
- No critical information depends only on color, hover, memory, or a one-time tutorial.
- Choices, defaults, recommendations, prices, consent, and AI behavior are transparent.
- Novel patterns have a user-centered justification.
- High-impact assumptions have a validation plan.
- UX issues are prioritized by user impact and evidence, not visual preference.

## 14. Reusable Claude Prompt

Copy the block below after this file is added to the project:

```text
Apply the Claude UX/UI Design Standard in CLAUDE-UX.md to this task.

Task: [describe the feature, screen, flow, implementation, or review]
Primary users: [users]
Primary goal: [goal]
Platform and stack: [platform/stack]
Constraints: [business, technical, accessibility, compliance, timeline]
Available evidence: [research, analytics, screenshots, code, or “none”]
Desired deliverable: [audit, wireframe specification, UI copy, component spec, frontend code, test plan]

Instructions:
1. Identify any material missing context and ask only high-impact questions.
2. State assumptions when proceeding without answers.
3. Optimize for task success, accessibility, error recovery, clarity, and ethical choice before visual novelty.
4. Apply only relevant UX laws and explain concrete implementation—not theory alone.
5. Include all relevant interface states and responsive behavior.
6. Produce testable acceptance criteria.
7. Flag dark patterns, unsupported claims, and conflicts between laws.
8. Distinguish standards, research, analytics, heuristics, and assumptions.
```

## 15. Extension Protocol

Claude may build on this file, but additions must follow these rules:

1. Add a new rule only when it addresses a recurring design decision not already covered.
2. Mark its evidence level: standard, research, analytics, heuristic, or assumption.
3. Include scope, implementation guidance, misuse, and validation.
4. Never weaken accessibility, privacy, security, informed consent, or user control.
5. Never turn a contextual research finding into an absolute universal threshold.
6. Record the version, date, rationale, and source for substantive changes.
7. Prefer editing an existing rule over creating a duplicate.
8. Keep project-specific rules in a clearly labeled appendix so the general standard remains portable.

Recommended project appendix structure:

```text
## Project Appendix
Product:
Primary users:
Supported platforms:
Design system:
Accessibility target:
Performance targets:
Critical journeys:
Regulatory constraints:
Domain vocabulary:
Known user evidence:
Approved deviations from this standard:
Decision log:
```

## 16. Attribution and Use

The underlying catalog and law names are associated with **Laws of UX by Jon Yablonski** (https://lawsofux.com/). The site currently displays “Laws of UX © Jon Yablonski 2026.”[cite:37] This file uses original summaries, operational guidance, ethical constraints, and acceptance criteria rather than copying the site's full articles. Consult the original site and Jon Yablonski's published work for the author's explanations, examples, origins, and further-reading lists.

The accessibility additions draw on W3C's WCAG 2.2 material.[cite:17] The recognition-over-recall guidance is consistent with Nielsen Norman Group's usability heuristics and its explanation that visible cues make recognition easier than unaided recall.[cite:16][cite:19]
