/**
 * Conversation mode's mic stream to the bridge: the device-rate samples the
 * recorder captures, as the 16 kHz mono 16-bit PCM the bridge's speech pipeline
 * reads. Pure, tested in server/src/pcmStream.test.ts.
 */

/**
 * A downsampler that carries its state across buffers, so a stream cut into
 * arbitrary pieces comes out exactly as the whole would. Each output sample
 * averages the input span it covers (enough anti-aliasing for speech).
 */
export function createDownsampler(fromRate: number, toRate = 16_000): (input: Float32Array) => Int16Array {
  const ratio = fromRate / toRate;
  let carry = new Float32Array(0);
  /** Position of the next output sample in `carry`, in input samples. */
  let pos = 0;
  return (input) => {
    const buf = new Float32Array(carry.length + input.length);
    buf.set(carry);
    buf.set(input, carry.length);
    const out = new Int16Array(Math.max(0, Math.floor((buf.length - pos) / ratio)));
    let n = 0;
    while (n < out.length) {
      const start = Math.floor(pos);
      const end = Math.min(buf.length, Math.floor(pos + ratio));
      let sum = 0;
      for (let i = start; i < end; i++) sum += buf[i];
      const v = Math.max(-1, Math.min(1, end > start ? sum / (end - start) : 0));
      out[n++] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff);
      pos += ratio;
    }
    const used = Math.floor(pos);
    carry = buf.slice(used);
    pos -= used;
    return out;
  };
}

/** Little-endian bytes of 16-bit samples as raw base64, the wire format of `voiceAudio`. */
export function int16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
