// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import { z } from 'zod';
import {
  STUDIO_DURATIONS,
  STUDIO_MAX_SECONDS,
  STUDIO_MIN_SECONDS,
  type StudioOutline,
  type StudioRevision,
} from '@lines/shared';
import { WEATHER_SCENE, type StudioScene } from './studioCompatibility.ts';

export const MAX_SCENE_CHARS = 48000;
// Keep the previous worst case (64 global + 24 shots × 24 local cues), but
// let the score use that budget wherever the music and effects belong.
const MAX_CUES = 640;
const MAX_AUDIO_SECONDS = 120;
const MAX_NOTES = 64;
const MIN_NOTE_SECONDS = 0.02;

// All agent-supplied artwork is data. In particular, shapes have numeric points,
// never SVG markup, image URLs, paths to local assets or executable expressions.
const between = (lo: number, hi: number) => z.number().min(lo).max(hi);
const time = between(0, STUDIO_MAX_SECONDS);
const position = between(-150, 250);
const size = between(0.1, 250);
const angle = between(-1080, 1080);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const copy = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\u0000-\u001f]*$/);
const frequency = between(32, 4000);
const shapes = [
  'robot',
  'logo',
  'partner',
  'mic',
  'wave',
  'composer',
  'session',
  'cursor',
  'spark',
  'ticket',
  'bubble',
  'text',
  'button',
  'rect',
  'circle',
  'polygon',
  'mug',
  'book',
  'cat',
  'scissors',
] as const;
const paperSounds = ['pluck', 'rustle', 'snip', 'snap'] as const;
const sounds = [
  'robot',
  'tone',
  'bell',
  'click',
  'pop',
  'whoosh',
  'keys',
  'kick',
  'snare',
  'noise',
  ...paperSounds,
] as const;
const expressions = ['open', 'wide', 'tired', 'blink', 'wink', 'smile'] as const;
const gaze = between(-1, 1);
const cue = z.strictObject({
  kind: z.enum(sounds),
  at: time,
  duration: between(MIN_NOTE_SECONDS, STUDIO_MAX_SECONDS),
  hz: frequency.optional(),
  toHz: frequency.optional(),
  notes: z.array(frequency).min(1).max(MAX_NOTES).optional(),
  wave: z.enum(['sine', 'triangle', 'square', 'saw']).optional(),
  gain: between(0, 1).optional(),
  pan: between(-1, 1).optional(),
});
const layer = z.strictObject({
  kind: z.enum(shapes),
  x: position,
  y: position,
  size,
  height: size.optional(),
  angle: angle.optional(),
  color: color.optional(),
  text: copy(96).optional(),
  pose: z.enum(['stand', 'wave', 'yay', 'type', 'talk', 'listen', 'hold']).optional(),
  character: z.number().int().min(0).max(3).optional(),
  act: z
    .array(z.tuple([time, gaze, gaze, between(-45, 45), z.enum(expressions)]))
    .min(1)
    .max(24)
    .optional(),
  hand: z
    .array(z.tuple([time, between(0, 85), between(-65, 72), angle]))
    .min(1)
    .max(24)
    .optional(),
  prop: z.enum(['scissors', 'book', 'mug']).optional(),
  start: time.optional(),
  end: time.optional(),
  enter: z.enum(['pop', 'rise', 'slide', 'fade']).optional(),
  ease: z.enum(['smooth', 'linear', 'hold']).optional(),
  move: z
    .array(z.tuple([time, position, position, size, angle.optional()]))
    .max(24)
    .optional(),
  points: z
    .array(z.tuple([between(0, 100), between(0, 100)]))
    .min(3)
    .max(48)
    .optional(),
});
const shot = z.strictObject({
  at: time,
  background: color.optional(),
  transition: z.enum(['cut', 'push', 'zoom', 'fade']).optional(),
  layers: z.array(layer).min(1).max(32),
  sounds: z.array(cue).optional(),
});
const timeline = z.strictObject({
  seconds: z.number().int().min(STUDIO_MIN_SECONDS).max(STUDIO_MAX_SECONDS),
  finish: z.literal('paper').optional(),
  brand: copy(36),
  partner: copy(36)
    .or(z.literal(''))
    .nullish()
    .transform((v) => v ?? ''),
  background: color,
  accent: color,
  footer: copy(80).optional(),
  shots: z.array(shot).min(1).max(24),
  track: z.array(cue).optional(),
});

export type Timeline = z.infer<typeof timeline>;
export type Film = StudioScene | Timeline;
type Shot = Timeline['shots'][number];

/** An approval from 1.1.0 cannot include new drawing or sound instructions. */
export function usesPaperTools(film: Film) {
  if (!('shots' in film)) return false;
  const hasFoley = (cues: Shot['sounds']) =>
    cues?.some((cue) => paperSounds.some((kind) => kind === cue.kind));
  return (
    !!film.finish ||
    hasFoley(film.track) ||
    film.shots.some(
      (shot) =>
        hasFoley(shot.sounds) ||
        shot.layers.some((layer) => layer.act || layer.hand || layer.prop || layer.kind === 'scissors'),
    )
  );
}

export function parseTimeline(input: unknown): Timeline {
  const result = timeline.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw Error('Invalid timeline ' + issue.path.join('.') + '. ' + issue.message.slice(0, 240));
  }
  const film = result.data;
  if (film.shots[0].at !== 0) throw Error('Start the first shot at 0 seconds.');
  const cueCount = film.shots.reduce((count, s) => count + (s.sounds?.length ?? 0), film.track?.length ?? 0);
  if (cueCount > MAX_CUES)
    throw Error(
      `The score has ${cueCount} sound cues. Use at most ${MAX_CUES} across the track and all shots. ` +
        'Group evenly spaced tones into one cue using notes.',
    );
  let audioSeconds = 0;
  const checkSounds = (items: Shot['sounds'], length: number, where: string) => {
    for (const [j, s] of (items ?? []).entries()) {
      if (s.at + s.duration > length + 1e-6)
        throw Error(
          where + ' sound ' + (j + 1) + ' extends past the cut. Use track for sounds spanning shots.',
        );
      if (s.notes && s.duration + 1e-6 < s.notes.length * MIN_NOTE_SECONDS)
        throw Error(where + ' sound ' + (j + 1) + ' has too many notes for its duration.');
      audioSeconds += s.duration;
    }
  };
  checkSounds(film.track, film.seconds, 'Track');
  for (const [i, shot] of film.shots.entries()) {
    const length = (film.shots[i + 1]?.at ?? film.seconds) - shot.at;
    const where = 'Shot ' + (i + 1);
    if (length < 0.24) throw Error(where + ' needs at least 0.24 seconds before the next cut or end.');
    checkSounds(shot.sounds, length, where);
    for (const [j, item] of shot.layers.entries()) {
      const name = where + ', layer ' + (j + 1);
      const start = item.start ?? 0;
      const end = item.end ?? length;
      if (end > length + 1e-6 || end - start < 1 / 12 - 1e-6) throw Error(name + ' falls outside the shot.');
      if (['ticket', 'text', 'session', 'bubble', 'composer', 'button'].includes(item.kind) && !item.text)
        throw Error(name + ' needs text.');
      if (item.kind === 'partner' && !film.partner) throw Error(name + ' needs a partner brand.');
      if (item.kind === 'polygon' && !item.points) throw Error(name + ' needs polygon points.');
      if (item.kind !== 'robot' && (item.act || item.hand || item.prop))
        throw Error(name + ' needs a robot for acting, hand targets or a held prop.');
      for (const track of [item.act, item.hand]) {
        let prior = -1;
        for (const [at] of track ?? []) {
          if (at < start || at <= prior || at > end + 1e-6)
            throw Error(name + ' needs increasing performance times within the layer.');
          prior = at;
        }
      }
      let last = start;
      for (const [at] of item.move ?? []) {
        if (at <= last || at > end + 1e-6)
          throw Error(name + ' needs increasing keyframe times inside the shot.');
        last = at;
      }
    }
  }
  if (audioSeconds > MAX_AUDIO_SECONDS + 1e-6)
    throw Error(
      `Use up to ${MAX_AUDIO_SECONDS} seconds of combined audio across the film. Overlapping sounds count separately.`,
    );
  if (film.brand.toLowerCase() === 'lines' && film.partner.toLowerCase() === 'kubi')
    film.footer = WEATHER_SCENE.footer;
  // The normalized scene is saved and parsed again for revisions and masters.
  if (JSON.stringify(film).length > MAX_SCENE_CHARS) throw Error('Scene is too long.');
  return film;
}

// The same contract accompanies old saved workflows and fresh runs. An agent
// may propose a creative change outside the stage's vocabulary and say so.
export const stageGuide = [
  'Video Studio timeline v2. Use a free sequence of shots. All layer kinds and sound effects below are options.',
  'Direct each shot and its sound. Return one JSON film, without commands, files or code. You may precede it with a short explanation. If a request cannot be rendered, explain why with {"unsupported":"reason"} instead of faking the effect in captions.',
  'Use JSON numbers for all numeric values, including sizes and keyframes. Write digits without quotes. Check the complete JSON before returning it.',
  `Film: {seconds,finish?,brand,partner:"" for solo,background,accent,footer?,shots:[...],track?:[sounds]}. Use the requested length in whole seconds (${STUDIO_MIN_SECONDS}–${STUDIO_MAX_SECONDS} supported). Colors are #RRGGBB. Use only these keys. Features are not partner brands.`,
  '1–24 shots in chronological order: {at,background?,transition?,layers:[...],sounds?:[...]}. at is absolute seconds, first 0, cuts at least 0.24s apart. Transitions cut, push, zoom or fade. All layer and sound times are seconds from shot start. Use track with absolute times for sounds spanning shots.',
  'Optional film key finish:"paper" adds textured paper, lifted edges, torn title strips and articulated robots. Use it for Desk Crew. Keep one recognizable actor across shots, including reaction close-ups. Avoid rebuilding faces from loose shapes.',
  'Up to 32 layers per shot, drawn back to front: {kind,x,y,size,height?,angle?,color?,text?,start?,end?,enter?,ease?,move?,pose?,character?,points?,act?,hand?,prop?}. Kinds: ' +
    shapes.join(', ') +
    '.',
  'x,y are center percentages of frame from top left. size is width in % of short edge for props/robots, % of frame width for text, panels, wave and polygons. height is % of short edge. Angle in degrees. enter: pop, rise, slide or fade. move: [[time,x,y,size,angle?],...] strictly after start, increasing, within shot. ease: smooth, linear or hold. Polygon points [[x,y],...] in 0–100 local coordinates.',
  'Robots: character 0–3, pose stand/wave/type/yay/talk/listen/hold. Provide text for text, ticket, bubble, button, session and composer. Keep it short. Composer types the words over its lifetime. Session draws one running card. Logo uses brand.',
  'Direct a robot with act:[[time,lookX,lookY,headTilt,expression],...]. Gaze -1 to 1 (right and down positive), tilt -45 to 45 degrees. Expressions: ' +
    expressions.join(', ') +
    '. Lead a gesture with the eyes, time the reaction, then let it settle. Face center is about 28% of robot size above its anchor.',
  'Optional robot prop: mug, book or scissors. hand:[[time,x,y,angle],...] targets the right hand relative to the robot center, in percent of its size (x 0–85, y -65–72). For act and hand use 1–24 increasing shot-local times within the layer. The first pose holds until its time. A snip cue closes scissors. Pluck is a pitched string, rustle is paper, snap is a latch.',
  'Tickets, bubbles, buttons and session cards use dark lettering. Choose light fills for these layers. Footers use warm white lettering, so give them a dark background. Leave clearance for moving hands, antennas and cursors.',
  'Sound: {kind,at,duration,hz?,toHz?,notes?,wave?,gain?,pan?}. Kinds: ' +
    sounds.join(', ') +
    '. Notes are sequential frequencies (32–4000 Hz), gain 0–1, pan -1 to 1. Tone wave sine/triangle/square/saw. Schedule original melody, percussion and effects explicitly. No default soundtrack. Keep sounds inside shot or use track.',
  `Use at most ${MAX_CUES} sound cues and ${MAX_AUDIO_SECONDS} seconds of combined audio across track and all shot sounds. Count overlapping sounds separately. Each cue needs at least ${MIN_NOTE_SECONDS}s per note. Group evenly spaced tones into one cue with up to ${MAX_NOTES} notes.`,
  `Keep the complete response under ${MAX_SCENE_CHARS} characters. Use compact JSON for dense scores.`,
  'If a robot speaks, synchronize a robot sound (synthesized syllables, no spoken words) with pose talk and a caption. Mic and wave react to that cue.',
  'Honor the latest request. A fresh direction calls for a new visual idea, shot structure and rhythm. For targeted edits preserve unrelated work. Keep the story legible on mute and respect factual limits.',
].join('\n');

// Only change the run setting for an explicit whole-film request. A hold,
// timestamp, cue duration, range or local edit must not retime the entire ad.
export function requestedDuration(text: string): string | undefined {
  if (
    /\b(?:(?:auto|default) (?:length|duration)|back to (?:auto|15\s*[-–]\s*20\s*(?:s|secs?|seconds?)))\b/i.test(
      text,
    )
  )
    return '';
  const subject =
    /\b(?:duration|length|runtime|total|ad|film|video|clip|spot|version)(?:\s*(?:[:=]|of|is|to))?$/i;
  const change =
    /\b(?:make|try|let['’]s do|can we do|go with|trim|cut|shorten|extend|stretch|retime|reduce|set|change|bring)(?: (?:it|this))?(?: (?:down|up))?(?: to)?$/i;
  for (const match of text.matchAll(/\b(\d+)[\s-]*(?:s|secs?|seconds?)\b/gi)) {
    if (!STUDIO_DURATIONS.includes(match[1])) continue;
    const before = text
      .slice(Math.max(0, match.index! - 80), match.index)
      .trimEnd()
      .replace(/\s+/g, ' ');
    const after = text.slice(match.index! + match[0].length).trimStart();
    if (/\d\s*(?:[.:\-–—]|to|or)$|\b(?:at|for|by|from|plus|minus)$/i.test(before)) continue;
    if (/^(?:(?:longer|shorter|more|less|extra|of|for|per|each|to|or)\b|[–—-]\s*\d)/i.test(after)) continue;
    const intent = before.replace(/\s+(?:exactly|about|around|like|a)$/i, '');
    if (
      (!before && /^(?:instead|please|long)?[.?!]*$/i.test(after)) ||
      /^(?:total|overall|ad|film|clip|video|spot|version|cut)\b/i.test(after) ||
      subject.test(intent) ||
      change.test(intent)
    )
      return match[1];
  }
}

// Conservative checks for explicit requests. Never force a different cut for a
// spelling correction or a different score just because another draft exists.
export function revisionNeeds(text: string): StudioRevision['needs'] {
  const needs: StudioRevision['needs'] = [];
  if (/\b(only|just)\b.{0,18}\b(text|caption|copy|wording|spelling|colou?r|pitch|typo)\b/i.test(text))
    return needs;
  const request = text
    .replace(
      /\b(?:keep|preserve|same|without changing|do not change|don't change)\b[^.,;\n]{0,20}?\b(motion|music|soundtrack|sound|animation|audio|timing|pacing|structure|shot order|storyboard|staging)\b/gi,
      '',
    )
    .replace(
      /\b(motion|music|soundtrack|sound|animation|audio|timing|pacing)\b (?:stays? )?unchanged\b/gi,
      '',
    );
  const visual =
    /\b(animate|animation|choreograph\w*|motion|movement|recompose|staging|blocking|reimagine|redesign|shot order|more dynamic|more cinematic|new direction)\b/i;
  const recut =
    /\b((?:too|very|feels?|looks?) similar|much difference|(?:still|looks?) the same|(?:very|completely|totally|genuinely|radically) different|repetitive|same formula|keeps? repeating)\b/i;
  const restructure =
    /\b(?:(?:new|fresh|different|(?:change|rethink)(?: the)?) (?:direction|structure|storyboard|shot order|take|story|approach)|start (?:over|from scratch)|reimagine)\b/i;
  const sound = /\b(hear|audio|sound(?:s|track| effects?)?|sfx|score|music|melody|percussion|silent|mute)\b/i;
  const structure = restructure.test(request) || (recut.test(request) && !sound.test(request));
  if (visual.test(request) || structure) needs.push('action');
  if (structure) needs.push('structure');
  if (/\b(pacing|retime|timing|faster cuts|slower cuts)\b/i.test(request)) needs.push('timing');
  if (sound.test(request)) needs.push('sound');
  if (!/\b(no|remove|without|mute|silent|stop|don't|do not)\b/i.test(request)) {
    if (
      /\brobot\w*\b/i.test(request) &&
      (/\b(talk\w*|speak\w*|voice|speech)\b/i.test(request) || /\brobot(?:ic)? sounds?\b/i.test(request))
    )
      needs.push('robot');
    if (
      /\b(show|see|visuali[sz]e|animat\w*)\b/i.test(request) &&
      /\b(mic(?:rophone)?|pick\w* up (?:the |my |your )?voice|waveform)\b/i.test(request) &&
      /\b(voice|speech|pickup|hear|sound|audio|pick\w* up|waveform|speak\w*|talk\w*)\b/i.test(request)
    )
      needs.push('pickup');
  }
  return needs;
}

function audibleCues(film: Timeline) {
  return [
    ...(film.track ?? []),
    ...film.shots.flatMap((s) => (s.sounds ?? []).map((c) => ({ ...c, at: s.at + c.at }))),
  ].filter((c) => c.gain !== 0);
}

// Describe what occupies the frame using only validated enums and coarse geometry.
// Ignore copy, palette, decorative layers and small keyframe nudges.
function shotOutline({ layers }: Shot, motifs: Set<string>, first: boolean, last: boolean) {
  const subjects = layers.filter((l) => !['spark', 'rect', 'circle', 'polygon', 'text'].includes(l.kind));
  const counts = new Map<string, number>();
  const motion = new Set<string>();
  for (const layer of subjects.length ? subjects : layers) {
    const name =
      layer.kind === 'robot'
        ? (layer.size >= 45 ? 'close ' : '') +
          'robot(' +
          (layer.pose ?? 'stand') +
          ')' +
          (layer.prop ? ' with ' + layer.prop : '')
        : layer.kind;
    counts.set(name, (counts.get(name) ?? 0) + 1);
    if (first) motifs.add('opens with ' + name);
    if (last) motifs.add('ends with ' + name);
    for (const [, x, y, size, angle] of layer.move ?? []) {
      if (Math.abs(size - layer.size) >= 15) motion.add(size > layer.size ? 'in' : 'out');
      if (Math.abs(x - layer.x) >= 25) motion.add(x > layer.x ? 'right' : 'left');
      if (Math.abs(y - layer.y) >= 25) motion.add(y > layer.y ? 'down' : 'up');
      if (Math.abs((angle ?? 0) - (layer.angle ?? 0)) >= 60) motion.add('turn');
    }
  }
  for (const [name, count] of counts) if (count > 1) motifs.add(count + ' × ' + name + ' together');
  const cast = [...counts].sort().map(([name, count]) => (count > 1 ? count + ' ' : '') + name);
  return cast.join('+') + (motion.size ? ' ' + [...motion].sort().join('/') : '');
}

export function studioOutline(film: Film): StudioOutline {
  if (!('shots' in film)) {
    return {
      shots: ['introduction', 'question', 'design', '3 sessions', 'reveal', 'decision', 'outro'],
      pacing: film.seconds + 's, fixed cuts',
      sound: film.rhythm,
    };
  }
  const lengths = film.shots.map((s, i) => +((film.shots[i + 1]?.at ?? film.seconds) - s.at).toFixed(1));
  const cuts = new Set(film.shots.slice(1).map((s) => s.transition ?? 'cut'));
  const motifs = new Set<string>();
  const shots = film.shots.map((s, i) => shotOutline(s, motifs, i === 0, i === film.shots.length - 1));
  const cues = audibleCues(film);
  const totals = new Map<string, number>();
  for (const cue of cues) totals.set(cue.kind, (totals.get(cue.kind) ?? 0) + cue.duration);
  const palette = [...totals].sort((a, b) => b[1] - a[1]).map(([kind]) => kind);
  if (palette.length) motifs.add('predominant sound: ' + palette[0]);
  return {
    shots,
    pacing: lengths.join('/') + 's ' + [...cuts].join('/'),
    sound: cues.length ? cues.length + ' cues, led by ' + palette.slice(0, 4).join('+') : 'silent',
    motifs: [...motifs].slice(0, 32),
  };
}

// Two different storyboards can still keep using the same opening, actor
// grouping or musical lead. Surface those choices as guidance, never a veto.
export function recurringMotifs(history: StudioOutline[]) {
  const counts = new Map<string, number>();
  for (const film of history)
    for (const motif of film.motifs ?? []) counts.set(motif, (counts.get(motif) ?? 0) + 1);
  return [...counts].filter(([, n]) => n > 1).map(([motif]) => motif);
}

/** Match ordered shots, tolerating an inserted cut or a swapped prop in a longer film. */
export function similarStaging(a: StudioOutline, b: StudioOutline) {
  // Longest common subsequence. Both inputs have at most 24 shots.
  let matches = Array<number>(b.shots.length + 1).fill(0);
  for (const shot of a.shots) {
    const row = [0];
    for (const [j, other] of b.shots.entries())
      row.push(shot === other ? matches[j] + 1 : Math.max(row[j], matches[j + 1]));
    matches = row;
  }
  return matches[b.shots.length] >= 0.75 * Math.max(a.shots.length, b.shots.length);
}

function changes(scene: Film) {
  if (!('shots' in scene)) {
    const { seconds, rhythm, transpose, background, accent, motif, symbol, ...copy } = scene;
    return {
      action: [motif, motif === 'symbol' ? symbol : null],
      timing: seconds,
      sound: [rhythm, transpose],
      palette: [background, accent],
      copy,
    };
  }
  const layers = scene.shots.flatMap((s) => s.layers);
  return {
    action: scene.shots.map((s) => [
      s.transition ?? 'cut',
      s.layers.map(({ text, color, ...motion }) => motion),
    ]),
    timing: [
      scene.seconds,
      ...scene.shots.map((s) => [
        s.at,
        ...s.layers
          .filter((l) => l.start || l.end || l.move?.length || l.act || l.hand)
          .map((l) => [
            l.start ?? 0,
            l.end,
            ...[l.move, l.act, l.hand].map((keys) => keys?.map(([at]) => at)),
          ]),
      ]),
    ],
    sound: audibleCues(scene),
    palette: [
      scene.finish,
      scene.background,
      scene.accent,
      ...scene.shots.flatMap((s, i) => [
        ...(s.background ? [[i, s.background]] : []),
        ...s.layers.flatMap((l, j) => (l.color ? [[i, j, l.color]] : [])),
      ]),
    ],
    copy: [scene.brand, scene.partner, scene.footer, ...layers.flatMap((l) => (l.text ? [l.text] : []))],
  };
}

function checkPerformance(film: Film, needs: StudioRevision['needs']) {
  if (!needs.includes('pickup') && !needs.includes('robot')) return;
  const shots = 'shots' in film ? film.shots : [];
  const cues = 'shots' in film ? audibleCues(film) : [];
  // Both actions must share an audible cue, even if a cut separates them.
  const overlaps = (cue: (typeof cues)[number], kind: 'robot' | 'pickup') =>
    shots.some((s, i) =>
      s.layers.some((layer) => {
        if (
          kind === 'robot'
            ? layer.kind !== 'robot' || layer.pose !== 'talk'
            : layer.kind !== 'mic' && layer.kind !== 'wave'
        )
          return false;
        const start = s.at + (layer.start ?? 0);
        const end = layer.end !== undefined ? s.at + layer.end : (shots[i + 1]?.at ?? film.seconds);
        return Math.min(end, cue.at + cue.duration) - Math.max(start, cue.at) >= 1 / 12;
      }),
    );
  const performance = needs.includes('robot')
    ? cues.filter((c) => c.kind === 'robot' && overlaps(c, 'robot'))
    : cues;
  if (needs.includes('robot') && !performance.length)
    throw Error('The robot needs an audible robot cue overlapping a talking pose.');
  if (needs.includes('pickup') && !performance.some((c) => overlaps(c, 'pickup')))
    throw Error('Show microphone pickup with a mic or wave layer timed to an audio cue.');
}

export function reviewRevision(before: Film | undefined, after: Film, needs: StudioRevision['needs']) {
  checkPerformance(after, needs);
  if (!before) return;
  const old = changes(before);
  const next = changes(after);
  const changed = (Object.keys(old) as (keyof typeof old)[]).filter(
    (k) => JSON.stringify(old[k]) !== JSON.stringify(next[k]),
  );
  if (!changed.length)
    throw Error('This revision repeats the previous preview. Ask for a specific change or retry.');
  if (needs.includes('action') && (!('shots' in after) || !changed.includes('action')))
    throw Error('The requested motion did not change. Retry with new shots, poses or keyframes.');
  if (needs.includes('structure') && similarStaging(studioOutline(before), studioOutline(after)))
    throw Error(
      'The storyboard still follows the previous preview. Rebuild the action, framing or shot order.',
    );
  if (needs.includes('timing') && !changed.includes('timing'))
    throw Error('The timing did not change. Retry with different cuts or keyframe times.');
  if (
    needs.includes('sound') &&
    (!changed.includes('sound') ||
      (!('shots' in after) && !('shots' in before) && before.rhythm === after.rhythm))
  )
    throw Error('The requested sound did not change. Retry with new audio cues.');
  return 'Changed ' + changed.map((k) => (k === 'action' ? 'staging' : k)).join(', ') + '.';
}
