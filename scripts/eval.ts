// Eval harness for the Answer pipeline.
//
//   npx tsx --env-file=.env.local scripts/eval.ts run [caseNumbers…]   generate every case (or the listed ones, 1-based)
//   npx tsx --env-file=.env.local scripts/eval.ts score [runIds…]      score runs (default: newest run per case title)
//
// `run` posts each case in evals/answers.json to the local dev server with skipEducative, so no Educative
// draft is created or overwritten. `score` checks each run's final Markdown and prints one row per case;
// compare the rows before and after a pipeline change and keep the change only if the scores improve.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'fs';
import path from 'path';
import { runCode } from '../lib/educative';
import { openaiJSON, parseJsonLoose } from '../lib/ai';
import { edpressoRepetitionPrompt } from '../lib/edpressoPrompts';

const ROOT = path.join(__dirname, '..');
const SERVER = process.env.EVAL_SERVER || 'http://localhost:3000';
const cases: any[] = JSON.parse(readFileSync(path.join(ROOT, 'evals/answers.json'), 'utf8')).cases;

async function runCase(c: any): Promise<void> {
  const t0 = Date.now();
  const res = await fetch(`${SERVER}/api/edpresso`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...c, skipEducative: true }),
  });
  if (!res.ok || !res.body) { console.log(`FAIL ${c.title}: HTTP ${res.status} ${await res.text()}`); return; }
  const reader = res.body.getReader();
  while (!(await reader.read()).done) { /* drain the event stream until the run ends */ }
  console.log(`done ${c.title} in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
}

function latestRuns(): any[] {
  const dir = path.join(ROOT, 'data/blogs');
  const all = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')));
  return cases.map((c) => all.filter((r) => r.request?.blogTitle === c.title && r.status !== 'failed' && r.markdown)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]).filter(Boolean);
}

async function score(run: any) {
  const md: string = run.markdown;
  const c = cases.find((x) => x.title === run.request?.blogTitle) || {};
  const issues: string[] = [];
  // Author FAQs, word for word.
  const faqBlock = (md.match(/\[\[FAQ widget\]\]([\s\S]*?)\[\[\/FAQ widget\]\]/) || [])[1] || '';
  const questions = [...faqBlock.matchAll(/^Q:\s*(.+)$/gm)].map((m) => m[1].trim());
  const authorFaqs = String(c.faqs || '').split('\n').map((s: string) => s.trim()).filter(Boolean);
  const missingFaqs = authorFaqs.filter((q: string) => !questions.includes(q));
  if (missingFaqs.length) issues.push(`missing FAQs: ${missingFaqs.join(' | ')}`);
  // Word budget.
  const words = run.edpresso?.wordCount ?? 0, budget = run.edpresso?.wordBudget ?? 0;
  if (budget && words > budget) issues.push(`over budget ${words}/${budget}`);
  // Headings: no H1, at least one H2.
  if (/^# /m.test(md.replace(/```[\s\S]*?```/g, ''))) issues.push('H1 heading in body');
  // Takeaways: 3–5 plain bullets.
  const take = (md.match(/> \*\*Key takeaways:\*\*\n((?:>.*\n?)+)/) || [])[1] || '';
  const bullets = take.split('\n').filter((l) => /^>\s*[-*]\s/.test(l));
  if (bullets.length < 3 || bullets.length > 5) issues.push(`${bullets.length} takeaways`);
  if (/\]\(http/.test(take)) issues.push('link in takeaways');
  // Code runs.
  const programs = [...md.matchAll(/\[code\]\s*\nLanguage:\s*(\S+)[\s\S]*?```[^\n]*\n([\s\S]*?)```[\s\S]*?\[\/code\]/g)];
  let codeFail = 0;
  for (const p of programs) {
    if (/^(bash|shell|sh|yaml|text|plaintext|json)$/i.test(p[1])) continue;
    const r = await runCode(p[1], p[2]);
    if (r.ran && (!r.ok || r.stderr.trim())) codeFail++;
  }
  if (codeFail) issues.push(`${codeFail} program(s) fail or write to stderr`);
  // Links resolve.
  const urls = [...new Set([...md.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]))];
  const dead: string[] = [];
  await Promise.all(urls.map(async (u) => {
    try { const r = await fetch(u, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(15000) }); if (r.status >= 400) dead.push(`${r.status} ${u}`); } catch { dead.push(`ERR ${u}`); }
  }));
  if (dead.length) issues.push(`dead links: ${dead.join(', ')}`);
  // Repetition: ideas stated in 3+ places.
  let repeated: any[] = [];
  try {
    const text = md.replace(/\[\[(FAQ|Quiz) widget\]\][\s\S]*?\[\[\/\1 widget\]\]/g, '').replace(/\[code\][\s\S]*?\[\/code\]/g, '[program]').replace(/\[image\][\s\S]*?\[\/image\]/g, '[image]');
    const plan: any = parseJsonLoose(await openaiJSON(edpressoRepetitionPrompt({ title: c.title, answerType: run.edpresso?.answerType || '', text })));
    repeated = (plan?.ideas || []).filter((i: any) => Number(i.count) >= 3);
  } catch { /* scoring continues without the repetition check */ }
  if (repeated.length) issues.push(`repeated 3+ times: ${repeated.map((i) => `${i.idea} (${i.count})`).join('; ')}`);
  const minutes = (new Date(run.updatedAt).getTime() - new Date(run.createdAt).getTime()) / 60000;
  return {
    title: c.title, runId: run.id, type: run.edpresso?.answerType, words, budget, programs: programs.length, codeFail,
    links: urls.length, dead: dead.length, missingFaqs: missingFaqs.length, repeatedIdeas: repeated.length,
    minutes: Number(minutes.toFixed(1)), score: Math.max(0, 10 - issues.length * 2 - repeated.length), issues,
  };
}

(async () => {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === 'run') {
    const pick = rest.length ? rest.map((n) => cases[Number(n) - 1]).filter(Boolean) : cases;
    const queue = [...pick];
    await Promise.all(Array.from({ length: Number(process.env.EVAL_CONCURRENCY || 3) }, async () => {
      while (queue.length) await runCase(queue.shift());
    }));
    return;
  }
  if (mode === 'score') {
    const dir = path.join(ROOT, 'data/blogs');
    const runs = rest.length ? rest.map((id) => JSON.parse(readFileSync(path.join(dir, `${id}.json`), 'utf8'))) : latestRuns();
    const rows = [];
    for (const r of runs) rows.push(await score(r));
    for (const r of rows) console.log(`${String(r.score).padStart(2)}/10  ${r.minutes}m  ${r.title}\n       ${r.issues.join('\n       ') || 'no issues'}`);
    mkdirSync(path.join(ROOT, 'evals/results'), { recursive: true });
    const out = path.join(ROOT, 'evals/results', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    writeFileSync(out, JSON.stringify(rows, null, 1));
    console.log(`\nSaved ${out}`);
    return;
  }
  console.log('Usage: scripts/eval.ts run [caseNumbers…] | score [runIds…]');
})();
