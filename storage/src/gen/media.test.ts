import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import sharp from 'sharp';
import { attachment, signingDate } from './files.ts';
import { MediaError, PEAKS, download, outsideUrl, peaksOf, readMedia, scrubFor, sheetOf, sniff, speechOf } from './media.ts';

const png = (width = 40, height = 20) => sharp({ create: { width, height, channels: 4, background: '#336699' } }).png().toBuffer();
const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const made = (ext: string, args: string[]) => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'gen-media-')), `x.${ext}`);
  execFileSync('ffmpeg', ['-v', 'error', ...args, file]);
  return readFileSync(file);
};

describe('files on their way in', () => {
  test('a model’s picture becomes WebP with a small one beside it', async () => {
    const m = await readMedia(await png(1000, 500), { convert: true });
    assert.deepEqual([m.kind, m.mime, m.width, m.height], ['image', 'image/webp', 1000, 500]);
    assert.equal(sniff(m.body)?.ext, 'webp');
    assert.equal((await sharp(m.thumb).metadata()).width, 640);
  });
  test('a user’s own file stays as it was sent', async () => {
    const body = await png();
    const m = await readMedia(body, { convert: false });
    assert.equal(m.mime, 'image/png');
    assert.ok(m.body.equals(body));
  });
  test('what is no picture, clip or sound is refused, whatever it is called', async () => {
    for (const bad of ['<svg xmlns="http://www.w3.org/2000/svg"/>', '<html><script>', 'MZ\x90\0 not a picture at all'])
      await assert.rejects(readMedia(Buffer.from(bad), { convert: false }), MediaError);
    await assert.rejects(readMedia((await png()).subarray(0, 40), { convert: true }), MediaError);
  });
  test('a clip has its size, length and first frame', { skip: hasFfmpeg ? false : 'no ffmpeg' }, async () => {
    const m = await readMedia(made('mp4', ['-f', 'lavfi', '-i', 'testsrc=size=320x180:duration=1:rate=10', '-pix_fmt', 'yuv420p']), { convert: true });
    assert.deepEqual([m.kind, m.width, m.height, m.seconds], ['video', 320, 180, 1]);
    assert.equal((await sharp(m.poster).metadata()).width, 320);
    assert.ok(m.thumb);
  });
  test('and a small copy: silent, 320 on its short side at most, any moment six frames away at most', { skip: hasFfmpeg ? false : 'no ffmpeg' }, async () => {
    const read = (clip: Buffer, entries: string) => {
      const file = path.join(mkdtempSync(path.join(tmpdir(), 'gen-media-')), 'x.mp4');
      writeFileSync(file, clip);
      return execFileSync('ffprobe', ['-v', 'error', '-show_entries', entries, '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split('\n');
    };
    const clip = (size: string, more: string[] = []) => made('mp4', ['-f', 'lavfi', '-i', `testsrc=size=${size}:duration=2:rate=24`, ...more, '-pix_fmt', 'yuv420p']);
    const small = async (size: string, more?: string[]) => (await readMedia(clip(size, more), { convert: true })).scrub!;
    const loud = await small('1280x720', ['-f', 'lavfi', '-i', 'sine=duration=2']);
    // Colours nobody named are HD's in both, which a small clip would not be taken for.
    assert.deepEqual(read(loud, 'stream=codec_type,width,height,color_space'), ['video,568,320,bt709']);
    assert.deepEqual(read(await small('360x640'), 'stream=width,height,color_space'), ['320,568,unknown']);
    assert.deepEqual(read(await small('162x90'), 'stream=width,height'), ['162,90'], 'no larger than it was');
    const alone = read(loud, 'frame=pict_type').map((t) => t[0]);
    assert.equal(alone.length, 30);
    assert.ok(alone.every((t, i) => (i % 6 ? t !== 'B' : t === 'I')), alone.join(''));
    assert.ok(Math.abs(Number(read(loud, 'format=duration')[0]) - 2) < 0.1);
  });
  test('its frames in one picture, each from the second it says', { skip: hasFfmpeg ? false : 'no ffmpeg' }, async () => {
    // As bright as it is late: black at first, white at the end.
    const ramp = (size: string, seconds: number) =>
      scrubFor(made('mp4', ['-f', 'lavfi', '-i', `nullsrc=size=${size}:duration=${seconds}:rate=24,format=gray,geq=lum='255*T/${seconds}'`, '-pix_fmt', 'yuv420p']));
    for (const [size, seconds, columns, count] of [['320x180', 6, 4, 12], ['180x320', 6, 6, 12], ['320x180', 0.5, 4, 7]] as const) {
      const sheet = (await sheetOf((await ramp(size, seconds))!))!;
      const { data, info } = await sharp(sheet.picture).greyscale().raw().toBuffer({ resolveWithObject: true });
      assert.deepEqual([sheet.columns, sheet.at.length, sheet.at[0]], [columns, count, 0]);
      assert.ok(seconds - sheet.at.at(-1)! < 0.12, 'up to its end');
      const [wide, high] = columns === 4 ? [400, 225] : [225, 400];
      assert.ok(Math.abs(info.width - columns * (wide + 4)) < 14 && Math.abs(info.height - (12 / columns) * (high + 4)) < 14, `${info.width}x${info.height}`);
      sheet.at.forEach((at, i) => {
        const [x, y] = [Math.round(((i % columns) + 0.5) * (info.width / columns)), Math.round((Math.floor(i / columns) + 0.5) * (info.height / (12 / columns)))];
        const grey = data[(y * info.width + x) * info.channels];
        assert.ok(Math.abs(grey - (255 * at) / seconds) < 255 * (0.08 / seconds) + 8, `${size} ${seconds} s, frame ${i}: ${grey} at ${at}`);
      });
    }
  });
  test('what is heard, for a speech model, from a sound or a clip', { skip: hasFfmpeg ? false : 'no ffmpeg' }, async () => {
    const wav = (await speechOf(made('mp3', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=44100'])))!;
    assert.deepEqual([wav.toString('latin1', 0, 4), wav.readUInt16LE(22), wav.readUInt32LE(24)], ['RIFF', 1, 16000]);
    assert.ok(Math.abs(wav.length - 2 * 32000) < 3000, String(wav.length));
    assert.equal(await speechOf(made('mp4', ['-f', 'lavfi', '-i', 'testsrc=duration=1', '-pix_fmt', 'yuv420p'])), undefined, 'a silent clip has none');
  });
  test('a sound has its length and its waveform', { skip: hasFfmpeg ? false : 'no ffmpeg' }, async () => {
    const m = await readMedia(made('wav', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2']), { convert: true });
    assert.deepEqual([m.kind, m.seconds, m.peaks?.length], ['audio', 2, PEAKS]);
    assert.equal(Math.max(...m.peaks!), 100);
  });
  test('peaks are the loudest of each stretch, against the loudest of all', () => {
    const samples = Buffer.alloc(8);
    [100, -200, 50, 0].forEach((v, i) => samples.writeInt16LE(v, i * 2));
    assert.deepEqual(peaksOf(samples, 2), [100, 25]);
    assert.deepEqual(peaksOf(Buffer.alloc(8), 2), [0, 0], 'silence is flat');
    assert.equal(peaksOf(Buffer.alloc(2), 2), undefined);
  });
});

describe('reading a result', () => {
  test('only over https, from the open internet, and through redirects too', async () => {
    for (const bad of ['http://cdn1.wiro.ai/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://localhost/x', 'https://storage.internal/x', 'file:///etc/passwd'])
      assert.throws(() => outsideUrl(bad), bad);
    const inward = (async () => new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/' } })) as unknown as typeof fetch;
    await assert.rejects(download('https://cdn1.wiro.ai/x', inward), MediaError);
  });
  test('stops at the limit', async () => {
    const big = (async () => new Response('x'.repeat(100))) as unknown as typeof fetch;
    await assert.rejects(download('https://cdn1.wiro.ai/x', big, 10), MediaError);
    assert.equal((await download('https://cdn1.wiro.ai/x', big)).length, 100);
  });
});

test('addresses stay the same for half an hour', () => {
  const at = Date.UTC(2026, 11, 27, 10, 1);
  assert.equal(signingDate(at).getTime(), signingDate(at + 28 * 60_000).getTime());
  assert.notEqual(signingDate(at).getTime(), signingDate(at + 30 * 60_000).getTime());
  assert.equal(attachment('a"b\n.png').includes('\n'), false);
});
