/**
 * fal.ai against what Lines has written of it (storage/src/gen/falModels.ts). By hand, with FAL_KEY set:
 *
 *   npx tsx server/scripts/spike-fal.ts --prices
 *     fal's own prices beside ours. Costs nothing.
 *   npx tsx server/scripts/spike-fal.ts --run krea/krea-3 [--image https://…]... [--prompt "…"] [--set resolution=2k]... [--mark "0.4,0.5 make it red" --regions]
 *     ONE REAL RUN, WHICH IS PAID. Prints what goes out, and every answer with its headers:
 *     where status and result are, and whether the result says what was billed (x-fal-billable-units).
 */
import { randomInt } from 'node:crypto';
import { costOf, draftFor, filesSent, givenTo, halfOf, type GenModel } from '../../shared/genAi.ts';
import { falInput, modelFromFal, type FalCurated } from '../../shared/genFal.ts';
import { CURATED } from '../../storage/src/gen/curated.ts';
import { krea3 } from '../../storage/src/gen/falModels.ts';
import { requestUrl } from '../../storage/src/gen/fal.ts';

const args = process.argv.slice(2);
const all = (name: string): string[] => args.flatMap((a, i) => (a === `--${name}` && args[i + 1] !== undefined ? [args[i + 1]] : []));
const key = process.env.FAL_KEY;
if (!key) throw new Error('Set FAL_KEY first');
const auth = { authorization: `Key ${key}` };
const models = CURATED.filter((c): c is FalCurated => c.provider === 'fal');

async function show(what: string, url: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(url, { ...init, headers: { ...auth, ...(init.headers as Record<string, string>) } });
  const data = await res.json().catch(() => null);
  console.log(`\n${what}: ${init.method ?? 'GET'} ${url} -> ${res.status}`);
  for (const [name, value] of res.headers) if (/^x-fal/i.test(name)) console.log(`  ${name}: ${value}`);
  console.log(JSON.stringify(data, null, 2));
  return data;
}

async function prices(): Promise<void> {
  const ours = models.flatMap((c) => [c.text, c.edit].flatMap((h) => (h ? [{ slug: c.slug, half: h }] : [])));
  const query = ours.map((o) => `endpoint_id=${encodeURIComponent(o.half.endpoint)}`).join('&');
  const res = await fetch(`https://api.fal.ai/v1/models/pricing?${query}`, { headers: auth });
  if (!res.ok) throw new Error(`fal answered HTTP ${res.status}: ${await res.text()}`);
  const { prices: theirs } = (await res.json()) as { prices: { endpoint_id: string; unit_price: number; unit: string; currency: string }[] };
  for (const { slug, half } of ours) {
    const their = theirs.find((p) => p.endpoint_id === half.endpoint);
    const mine = half.prices.map((p) => p.usd);
    const same = their && mine.some((usd) => Math.abs(usd - their.unit_price) < 1e-6);
    console.log(`\n${same ? 'same ' : 'CHECK'} ${slug} · ${half.endpoint}`);
    console.log(`  fal:  ${their ? `${their.unit_price} ${their.currency} per ${their.unit}` : 'no price'}`);
    console.log(`  ours: ${half.prices.map((p) => `${JSON.stringify(p.when)} ${p.usd}${p.perImage ? ` + ${p.perImage} an image` : ''} ${p.method}`).join('\n        ')}`);
    // One unit price does not hold the steps between sizes: the page has them, as text.
    const page = await fetch(`https://fal.ai/models/${half.endpoint}/llms.txt`).then((r) => r.text(), () => '');
    console.log(`  page: ${/## Pricing[^\n]*\n+([^]*?)\n+(?:For more details|## )/.exec(page)?.[1].replace(/\s+/g, ' ') ?? 'no text'}`);
  }
}

async function run(slug: string): Promise<void> {
  const c = models.find((x) => x.slug === slug);
  if (!c) throw new Error(`${slug} is none of fal's: ${models.map((x) => x.slug).join(', ')}`);
  const m: GenModel = modelFromFal(args.includes('--regions') ? krea3(true) : c);
  const marks = all('mark').map((line, i) => {
    const [, x, y, comment] = /^([\d.]+),([\d.]+)\s+(.*)$/.exec(line)!;
    return { id: `m${i}`, kind: 'number' as const, pts: [[Number(x), Number(y)]], comment };
  });
  const images = all('image');
  const refs = images.map((url, i) => ({ id: String(i), name: url, ...(i === 0 && marks.length ? { marks } : {}) }));
  const draft = draftFor(m, { prompt: all('prompt')[0] ?? 'A red armchair by a window, morning light', refs, values: Object.fromEntries(all('set').map((s) => s.split('=') as [string, string])) });
  const given = givenTo(m, draft);
  const files = filesSent(m, given);
  if (files.some((f) => f.as !== 'clean')) throw new Error('This model takes annotations on a drawn copy, which only the storage server draws');
  const half = halfOf(m, given.way);
  const input = falInput(m, draft, { files: files.map((f) => images[f.at]), count: 1, seed: randomInt(1, 9_999_999) });
  console.log(`${half.endpoint}, estimated at $${costOf(m, draft).total.toFixed(4)}\n${JSON.stringify(input, null, 2)}`);
  const sent = await show('submit', `https://queue.fal.run/${half.endpoint}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-fal-store-io': '0' }, body: JSON.stringify(input) });
  if (!sent?.request_id) return;
  const url = requestUrl(`${half.endpoint}#${sent.request_id}`);
  console.log(`\nLines reads it at ${url}, fal says ${sent.response_url}: ${url === sent.response_url ? 'the same' : 'NOT THE SAME'}`);
  for (;;) {
    await new Promise((r) => setTimeout(r, 2_000));
    const status = await fetch(`${url}/status`, { headers: auth }).then((r) => r.json() as Promise<{ status?: string }>);
    if (status.status === 'COMPLETED' || !/^IN_/.test(status.status ?? '')) break;
  }
  await show('status', `${url}/status`);
  await show('result', url);
}

const slug = all('run')[0];
if (args.includes('--prices')) await prices();
else if (slug) await run(slug);
else console.log('Say --prices, or --run <slug>');
