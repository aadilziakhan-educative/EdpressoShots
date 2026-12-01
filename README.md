# EdpressoShots

Generate Edpresso Shots (Educative Answers) optimized for SEO, GEO, AEO and AIO.

An internal Next.js tool that runs a multi-stage AI pipeline to produce a short, search-first Educative Answer. Stage output streams in real time, links are HTTP-verified, and images are generated in parallel. Each finished Shot is created on educative.io as an unpublished draft Answer, where a human reviewer checks and publishes it. Copy-ready Markdown is still available as a fallback.

## Run locally

```bash
git clone https://github.com/aadilziakhan-educative/EdpressoShots.git
cd EdpressoShots
cp .env.example .env.local   # add your OpenAI API key and Educative cookie
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). No login is required.

> **Node.js version:** 20 or later is required.

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `OPENAI_API_KEY` | **Yes** | Drives text generation, web research and image generation |
| `OPENAI_MODEL_DEFAULT` | No | Default model (`gpt-5.4`) |
| `OPENAI_MODEL_TEXTGEN` | No | Writer model (`gpt-5.4`) |
| `OPENAI_MODEL_LIGHT` | No | Fast model for small calls (`gpt-5.4-mini`) |
| `OPENAI_SEARCH_MODEL` | No | Web search model (`gpt-5-search-api`) |
| `EDUCATIVE_FLASK_AUTH` | No | `flask-auth` cookie of an educative.io account that can author Answers. When set, each Shot is created as a draft Answer. When empty, Shots stay local |

## What's inside

| Page | Route | Description |
|---|---|---|
| Edpresso Shots | `/edpresso` | List of Shots with search, status filter, stop and delete |
| New Shot | `/edpresso/new` | Input form. On submit it redirects to `/edpresso/{slug}--{id}` |
| Shot detail | `/edpresso/[id]` | Live progress, preview, copy-ready Markdown, meta title and description, link report, Markdown editor |
| Pipeline Graph | `/graph` | Visual DAG of every pipeline stage |
| Prompts | `/prompts` | Edit the prompt template for each stage. Edits take effect on the next run |

## How the pipeline works

The pipeline lives in `lib/edpressoPipeline.ts`. Its prompts are in `lib/edpressoPrompts.ts` and are registered for editing in `lib/edpressoPromptsRegistry.ts`.

**Inputs:** a title or search query, target keywords, FAQs (one per line), an optional language, an Answer type (or auto-detect), up to 3 optional competitor URLs, up to 2 Educative course links (one per line), up to 2 series or prerequisite Answer links with an optional Callout sentence, and an optional editor link of an existing Answer to replace (for example `https://www.educative.io/editor/answereditor/6241014612361216`).

**Answer types and body word budgets** (`ANSWER_TYPES`):

| Answer type | Body word budget | Images |
|---|---|---|
| Error | under 250 | 1 |
| Function or API | under 500 | 1 |
| How-to with multiple methods | 500 to 1,000 | 2 |
| Concept | up to 1,000 | 2 |
| Technology | up to 1,000 | 2 |
| Comparison (X vs Y, differences between) | up to 1,000 | 2 |

Each type has its own section structure, which is passed into the prompts as a string. A comparison Answer introduces each item, then compares them one dimension at a time (numbered `###` subsections), each dimension with its own small example, then one summary table and a "Which should you choose?" closing. It has no code, formula, slides, or scoring model unless the items are programming languages or libraries. Only functions, how-tos, and concepts carry one running example through the whole Answer. A concept or algorithm Answer gives the general steps as a numbered list (or `### Step N:` subsections when a step needs a paragraph, code, or an image), then the dry run on the example as a Slides widget, then the code on the same example. A simple bound such as O(n) is stated in a sentence, not a LaTeX widget. Body word counts exclude code, tables, images, widget placeholders, FAQ answers and line-by-line code explanations ("**Line N:** …").

**Stages:**

1. `classify` picks the Answer type and language. It also decides whether the topic is a command-line task (only those get a Terminal widget) and whether it is narrow, about one parameter, option or behavior. Narrow topics get an 800-word budget, 5–8 FAQs and no closing summary.
2. `competitor-research` and `link-discovery` run web searches in parallel. Research also collects the ways people phrase the question and the errors and warnings people search for with the topic.
   `faq-check` ranks People-also-ask questions by how closely they match the Answer's exact question. Every author FAQ is always included, word for word, however broad it is. People-also-ask questions are ranked by relevance, and duplicates are dropped. Question wording is never changed, not even spelling or capitalization, so FAQs match Google's People also ask word for word.
3. `link-verify` sends an HTTP GET to every candidate link, keeps 2xx responses and drops competitor domains.
4. `outline` plans the Answer. That covers the direct answer that opens it, the one `##` heading that carries the exact keyword, a running example that makes the point visible when the code runs, and the most searched errors.
   `quote-check` fetches each quote's source page and keeps the quote only if its exact words are there. Otherwise the fallback hook, a sourced fact or a scenario, is used.
5. `writer` drafts it, streaming output to the page. The first paragraph is a direct answer of 50 words or fewer, written as a featured snippet; the hook comes after it. Course links are not shown to the writer, so it never writes sentences just to hold a link. After the writer and the reviewer, line-number comments (`# 1`, `// 2`) are removed from code, along with unconfirmed quotes and any Terminal widget on a non-command-line topic.
6. `reviewer` checks the body against the checklist and tightens it, up to three passes, until it fits the word budget. The Quiz and FAQ are fact-checked separately.
   `code-check` runs every program on Educative (`POST /api/code/execute`, as the Code widget's Run button does). For each program, a verdict step judges whether the real output shows what the program is there to show. If not, a fix step rewrites it, and the rewrite is run and judged again, up to 3 attempts. A fix that fails never replaces a working program. With the code final, the text is aligned with the real output, and the line references and variable names are corrected. Programs that still fail are listed in a warning on the Shot page.
   `claim-check` compares every sentence next to a program with that program's real output and corrects contradictions sentence by sentence (for example a "**Line N:**" note saying a value matches when the output shows `FALSE`). It also reproduces every error or warning message quoted in the text with a tiny program on Educative and replaces a wrong quote with the real message. Finally it pulls testable behavior claims from the prose, takeaways, and FAQ answers ("as.factor() drops unused levels", "levels are sorted alphabetically"), tests each one on Educative with a tiny program across the inputs it covers, and corrects every sentence that states a false claim.
   `keyword-cap` keeps the exact primary keyword in only the first paragraph and one `##` heading, plus the title. Every other use, including headings, takeaways, captions and table titles, is rewritten into a phrasing people also search.
7. `link-guard` replaces any unverified URL with its anchor text.
   `doc-check` fetches the official documentation pages found during research and corrects any statement (body, Quiz or FAQ) that contradicts them. When research found none, it searches for the subject's official documentation or specification. A long page such as a whole specification is cut to the passages about the topic (scored by the title's words and the Answer's inline code), not its first pages.
   `body-links` makes sure the body links its closest verified Educative Answer and the official docs, placing them on existing words if the writer's links were lost.
   `related-answers` adds a Callout linking the series or prerequisite Answers the author gave. The author's sentence is kept word for word, with links added on its words; otherwise one is written. Prerequisites go right after the key takeaways; a later part of a series goes before the Quiz.
   `course-links` runs when course links were given. Course links are required: if no existing words fit, one existing sentence is rewritten minimally to name something the course teaches, and the link goes there. A course link that still can't be placed is shown as a warning on the Shot page. Each course link must appear exactly once in the body, on a fact, keyword, concept or example the sentence already has. It must never name the course or use advert wording such as "this course", "to learn more" or "covered in". Advert sentences are deleted, and duplicate links or links in headings, quotes, popups, the Quiz or the FAQ are removed. If a course is left unlinked, the model picks a numbered candidate sentence and the anchor words, and code inserts the link without changing any other text. Generic anchors ("the first method"), anchors containing inline code and anchors without a real topic word are rejected. A rejected placement is retried once, with the reasons. A rewritten sentence must also pass a grammar check (no wedged-in phrases or doubled "and"). Task and API pages about another programming language or the shell (an R Answer linking "How to check if a string contains a substring in Golang" or "The pipe operator in Linux") are rejected in the body and in FAQ answers; concept pages in any language stay linkable. A Quiz lead-in with no Quiz after it is removed, and any section written after the FAQ moves above it. The **Links** tab shows where each course link landed.
8. `seo-meta` and `images` run in parallel. As in the blog pipeline, images are required: the outline and writer must include the type's image count. If the draft still has fewer, `image-plan` adds the missing image tags to the sections that benefit most before generation.
   `transitions` adds a sentence between any two elements that sit back to back. `word-trim` then cuts prose if later stages pushed the body over budget. It never touches code, images, widgets or course links.

   `repetition` runs last, because rules in the writer prompt reduce repetition but don't remove it, and later stages (links, claim fixes, transitions) can add it back. A focused editor lists the Answer's main ideas and every place each one appears, even in different words, and keeps each idea in one place (two when the second adds something). It returns whole sentences to delete, each with the sentence that still states the idea elsewhere, and code applies a deletion only if that other sentence exists, the deletion isn't in an FAQ answer, keeps every link and popup, avoids code, tables, images, headings, FAQ questions and widgets other than the FAQ, leaves at least 3 takeaways, and never cuts code line explanations or the first sentence under a heading, and keeps the total cut under 12% of the body. It can drop a short closing section ("Choosing between…") that only restates earlier points, but never a core section, one holding an element or course link, or a comparison's "Which should you choose?".
9. `assemble` builds the preview HTML and copy-ready Markdown.
10. `educative` creates the Answer as an unpublished draft on educative.io (`lib/educative.ts`). It runs only when `EDUCATIVE_FLASK_AUTH` is set. A failure does not fail the run. Use **Send to Educative** or **Update on Educative** on the Shot page to retry or push edits to the same draft.
    When an existing Answer link was given, no new Answer is created. That Answer's whole content, title and tags are replaced by the Shot. Its published URL, canonical URL, programming and topic tags, and Docker setup are kept, so the live link doesn't change. The live page updates only when a reviewer publishes. The link and access to the Answer are checked before generation starts.

**Markdown format** (`lib/edpressoAssemble.ts`, safe on client and server): the saved Markdown is the single source of truth.

- The writer emits code and tables inside `[code]` and `[table]` tags, so line references match the code.
- Each `[image]` tag gets a `[Url]` once its image is generated.
- Image alt text: Educative's Image widget has no separate alt field. The published page uses the caption as the image's `alt` and `title`. So every caption is written as alt text: 8–20 words and at most 125 characters, saying what the image shows. A missing or generic caption ("Diagram", "Figure 2") is rebuilt from the image description (`imageAltText` in `lib/edpressoAssemble.ts`).
- Other widgets are `[[Quiz widget]] … [[/Quiz widget]]`-style placeholders that carry the full content: Quiz, FAQ, Pause and think (an open question with a hidden answer), Callout (the opening hook), Terminal (commands to try), Slides and LaTeX. When a Shot is sent to Educative, FAQ becomes Educative's FAQ widget for Answers (`FAQMarketing`, which also adds FAQPage structured data), Quiz a Quiz widget, Pause and think a StructuredQuiz widget, and LaTeX a Latex (math) widget. The formula is pre-rendered with KaTeX into the widget's `mdhtml`, one widget per formula. Formulas always go in a LaTeX widget, never in a code block. Slides become Educative's Slides widget (`CanvasAnimation`). The `images` stage generates one image per `Slide N:` line, with the whole walkthrough in every prompt so the style stays consistent. On send, each image is uploaded and placed on its own slide canvas. If any slide image is missing, the slides become a numbered list. The rest stay as labelled placeholders for the reviewer.
- Keyword popups use `#key# term: definition #key#`. They never appear in key takeaways: takeaways are plain sentences, so code strips popups (keeping the term) and links (keeping the words) from them.
- The outline gives each key point one home section (`ideaHomes`); the writer explains it there only, and notes, "Points to remember", transitions, Pause and think, captions and the closing add something new or are cut.
- History (creators, release years) appears only in concept and technology Answers. A concept Answer gets a Slides dry run, a program and a Complexity section only when its subject is an algorithm or data structure, not a process, model or principle.
- `claim-check` also rewrites sentences in Answers without a runnable language that quote a message in backticks the research never shows (an invented "error").
- An Answer never links to itself (the live page it replaces, or its own title's slug). Links must match the meaning their words have in the sentence. Added FAQ questions end at their question mark; author FAQs stay word for word. Em dashes become commas.
- `npx tsx --env-file=.env.local scripts/eval.ts run|score` runs the fixed test set in `evals/answers.json` (12 titles, without touching Educative) and scores each run: author FAQs, word budget, takeaways, code runs, links, and ideas repeated 3+ times.
- FAQ answers answer what the searcher means: a question whose wording points to another language ("the read() method on a file object" is a Python question) is answered for that language first, then related to the topic, never reinterpreted to fit the Answer.
- After the writer and again before assembly, code removes prose that retells a Slides widget's dry run, moves an "The next illustration shows …" sentence above its image, drops a "Line-by-line explanation" section left nearly empty, and strips course links and "covered in …" pointers from FAQ answers. `body-links` places links only on existing words; only required course links may rewrite a sentence.
- Code also rewrites "What is <non-noun phrase>?" headings ("What is Differences between …?" → "What are the differences between …?") and drops any FAQ-answer sentence that copies a body sentence word for word (the question itself is never changed).

Preview HTML, copy-ready Markdown and word counts are all derived from the saved Markdown, so edits on `/edpresso/[id]` stay consistent.

## Project layout

```
app/
  edpresso/                 List, new-Shot form, and detail pages
  graph/  prompts/          Pipeline graph and prompt editor
  api/edpresso/             POST start run (SSE) · GET list
  api/edpresso/[id]/        GET / PATCH / DELETE · stream (re-attach SSE) · cancel · educative (create or update draft)
  api/images/[...filepath]  Serves generated images from data/images
  api/prompts/              Prompt registry read / save / reset / rollback
lib/
  edpressoPipeline.ts       Pipeline stages, Answer types, event types
  edpressoPrompts.ts        Prompt templates
  edpressoPromptsRegistry.ts  Wraps prompts so UI edits apply without code changes
  edpressoAssemble.ts       Markdown → preview HTML, copy-ready Markdown, word counts
  runManager.ts             Background run registry; runs survive closed tabs
  storage.ts                One JSON file per run under data/blogs/
  promptStore.ts            File-backed, versioned prompt overrides under data/prompts/
  ai.ts  imageGen.ts        OpenAI text, search and image helpers
  educative.ts              Markdown → Educative editor blocks; creates the draft Answer and uploads images
  pipelineGraph.ts          Static graph rendered on /graph
```

Runtime data (Shot records, generated images, prompt overrides) is written to `data/`, which is git-ignored.
