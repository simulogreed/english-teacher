import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  pcm16ToWav,
  floatToPcm16,
  mixToMono,
  toBase64,
  transcribeBlob,
  STT_SAMPLE_RATE,
} from "@/lib/stt";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

class FakeOfflineAudioContext {
  constructor(
    public numberOfChannels: number,
    public length: number,
    public sampleRate: number,
  ) {}
  async decodeAudioData(): Promise<AudioBuffer> {
    const data = new Float32Array([0.5, -0.5, 1, -1]);
    return {
      numberOfChannels: 2,
      sampleRate: this.sampleRate,
      getChannelData: () => data,
    } as unknown as AudioBuffer;
  }
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
});

describe("pcm16ToWav", () => {
  it("packs PCM into a valid 44-byte-header WAV", () => {
    const samples = new Int16Array([0, 1, -1, 32767]);
    const wav = pcm16ToWav(samples, STT_SAMPLE_RATE);
    const ascii = (offset: number, len: number) =>
      String.fromCharCode(...wav.subarray(offset, offset + len));
    const view = new DataView(wav.buffer, wav.byteOffset);

    expect(ascii(0, 4)).toBe("RIFF");
    expect(ascii(8, 4)).toBe("WAVE");
    expect(ascii(12, 4)).toBe("fmt ");
    expect(ascii(36, 4)).toBe("data");
    expect(view.getUint32(4, true)).toBe(36 + samples.length * 2);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // моно
    expect(view.getUint32(24, true)).toBe(STT_SAMPLE_RATE);
    expect(view.getUint16(34, true)).toBe(16); // бит на сэмпл
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
    expect(wav.length).toBe(44 + samples.length * 2);
    expect(Array.from(new Int16Array(wav.buffer, 44))).toEqual(Array.from(samples));
  });
});

describe("floatToPcm16", () => {
  it("converts in-range values and clips out-of-range ones", () => {
    const out = floatToPcm16(new Float32Array([0, 1, -1, 2, -2, 0.5]));
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(32767);
    expect(out[2]).toBe(-32768);
    expect(out[3]).toBe(32767);
    expect(out[4]).toBe(-32768);
    expect(out[5]).toBe(16384);
  });
});

describe("mixToMono", () => {
  it("averages all channels", () => {
    const out = mixToMono([new Float32Array([1, 0]), new Float32Array([0, 1])]);
    expect(Array.from(out)).toEqual([0.5, 0.5]);
  });

  it("returns a single channel untouched", () => {
    const channel = new Float32Array([0.25]);
    expect(mixToMono([channel])).toBe(channel);
  });
});

describe("toBase64", () => {
  it("roundtrips bytes through atob", () => {
    const bytes = new Uint8Array([0, 1, 127, 128, 200, 255]);
    const decoded = atob(toBase64(bytes));
    expect(decoded).toBe(String.fromCharCode(0, 1, 127, 128, 200, 255));
  });

  it("handles payloads larger than one internal chunk", () => {
    const bytes = new Uint8Array(0x8000 * 2 + 5);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
    const decoded = atob(toBase64(bytes));
    expect(decoded.length).toBe(bytes.length);
    expect(decoded.charCodeAt(0)).toBe(0);
    expect(decoded.charCodeAt(0x8000)).toBe(bytes[0x8000]);
    expect(decoded.charCodeAt(decoded.length - 1)).toBe(bytes[bytes.length - 1]);
  });
});

describe("transcribeBlob", () => {
  it("encodes the blob to WAV and sends it to the local stt_transcribe command", async () => {
    vi.mocked(invoke).mockResolvedValue("  Hello world  ");
    const blob = new Blob([new Uint8Array(64)]);

    await expect(transcribeBlob(blob)).resolves.toBe("Hello world");

    expect(invoke).toHaveBeenCalledTimes(1);
    const [command, args] = vi.mocked(invoke).mock.calls[0];
    expect(command).toBe("stt_transcribe");
    const wavB64 = (args as { wavB64: string }).wavB64;
    const wav = Uint8Array.from(atob(wavB64), (c) => c.charCodeAt(0));
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe("RIFF");
    expect(wav.length).toBe(44 + 4 * 2); // заголовок + 4 сэмпла моно * Int16
  });

  it("throws an error named NoSpeech when the recognizer returns nothing", async () => {
    vi.mocked(invoke).mockResolvedValue("");
    const err = await transcribeBlob(new Blob([new Uint8Array(64)])).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).name).toBe("NoSpeech");
  });

  it("propagates command failures", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("stt: не найден бинарник"));
    await expect(transcribeBlob(new Blob([new Uint8Array(64)]))).rejects.toThrow(
      "stt: не найден бинарник",
    );
  });
});
