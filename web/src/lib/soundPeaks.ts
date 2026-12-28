/** One for each bar a sound is drawn with (AudioRow). */
const PEAKS = 170;

/** The loudest sample of each stretch, against the loudest of all: 0 to 100. */
export function peaksOf(samples: Float32Array, buckets = PEAKS): number[] | undefined {
  if (samples.length < buckets) return undefined;
  const loud = Array.from({ length: buckets }, (_, i) => {
    let max = 0;
    const to = Math.floor(((i + 1) * samples.length) / buckets);
    for (let at = Math.floor((i * samples.length) / buckets); at < to; at++) max = Math.max(max, Math.abs(samples[at]));
    return max;
  });
  const top = Math.max(...loud);
  return loud.map((v) => (top ? Math.round((v / top) * 100) : 0));
}
