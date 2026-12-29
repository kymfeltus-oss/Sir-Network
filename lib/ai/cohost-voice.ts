import "server-only";

import { keepMembersOut, PromptWriterError } from "@/lib/ai/prompt-answers";
import type { CohostVoice, VoiceProvider } from "@/lib/owner/cohost-types";

/* Turns a co-host line into an MP3. ElevenLabs is used when both keys are set: OpenAI closes its speech service on
   January 6, 2027 (developers.openai.com/api/docs/deprecations). */

export type Speech = { audio: Buffer; ms: number };
export type Speaker = {
  provider: VoiceProvider;
  /** About what a line costs, in millionths of a dollar. */
  costMicros(text: string): number;
  /** Refuses words that hold something about a member. `allow` is the co-host's own name. */
  speak(text: string, voice: CohostVoice, speed: number, allow?: string[]): Promise<Speech>;
};

const TIMEOUT_MS = 25_000;

/* Voices from ElevenLabs' own list of replacements for the stock voices it retires on December 31, 2026. They are in
   its Voice Library, which needs a paid plan to use from an app. */
const ELEVENLABS: Record<CohostVoice, { id: string; stability: number; style: number }> = {
  male: { id: "AaOhDHYJ1XLZk74lXhdE", stability: 0.5, style: 0.15 }, // Caleb, Trusted Guide
  female: { id: "OZ0L6eISlOejga3XjDFt", stability: 0.5, style: 0.15 }, // Talia, Warm Soft Guide
  upbeat: { id: "g7LVvkPWALzPxOQbF6OE", stability: 0.4, style: 0.3 }, // Jade, Upbeat and Natural
  hype: { id: "ktkP7Nsj67dw2zcplQYt", stability: 0.3, style: 0.6 }, // Lawrence, Bright and Informative
};
const OPENAI: Record<CohostVoice, { voice: string; instructions: string }> = {
  male: { voice: "cedar", instructions: "A confident, warm male talk show host. Clear, relaxed and sure of himself." },
  female: { voice: "marin", instructions: "A warm female talk show co-host. Friendly, smiling and natural." },
  upbeat: { voice: "coral", instructions: "An upbeat female talk show co-host. Bright, playful and quick." },
  hype: { voice: "ash", instructions: "A hype announcer opening a big live show. High energy and big emphasis, without shouting." },
};

/** Length of an MP3 in milliseconds, counted from its frames; 0 when it is not one. */
export function mp3Ms(data: Uint8Array) {
  const RATES = [44_100, 48_000, 32_000];
  const V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  let at = 0, ms = 0;
  // An ID3 tag comes first in some files; its size is stored seven bits to a byte.
  if (data[0] === 0x49 && data[1] === 0x44 && data[2] === 0x33) at = 10 + (data[6] << 21 | data[7] << 14 | data[8] << 7 | data[9]);
  while (at + 4 <= data.length) {
    const version = data[at + 1] >> 3 & 3, layer = data[at + 1] >> 1 & 3, kbps = data[at + 2] >> 4, rateIndex = data[at + 2] >> 2 & 3;
    if (data[at] !== 0xff || data[at + 1] >> 5 !== 7 || version === 1 || layer !== 1 || !kbps || kbps === 15 || rateIndex === 3) { at += 1; continue; }
    const rate = RATES[rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    at += Math.floor((version === 3 ? 144_000 : 72_000) * (version === 3 ? V1 : V2)[kbps] / rate) + (data[at + 2] >> 1 & 1);
    ms += (version === 3 ? 1152 : 576) / rate * 1000;
  }
  return Math.round(ms);
}

async function request(name: string, url: string, headers: Record<string, string>, body: unknown): Promise<Speech> {
  let response: Response, audio: Buffer;
  try {
    response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    audio = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    // It may have been made and charged for all the same, so its cost is not known.
    throw new PromptWriterError(error instanceof Error && error.name === "TimeoutError" ? `${name} took too long. Try again.` : `${name} could not be reached. Try again.`, null);
  }
  if (!response.ok) {
    const { status } = response;
    let code = "";
    try { const reply = JSON.parse(audio.toString("utf8")) as { detail?: { status?: string; code?: string }; error?: { code?: string } }; code = String(reply.detail?.code || reply.detail?.status || reply.error?.code || ""); } catch { /* Not every failure has a readable body. */ }
    console.error("Co-host voice request failed:", name, status, code.slice(0, 80));
    if (/quota|credit|payment|plan|billing/i.test(code) || status === 402) throw new PromptWriterError(`Your ${name} plan or credits don't cover this voice. Check your ${name} account.`, 0);
    if (status === 401 || status === 403) throw new PromptWriterError(`The ${name} key was not accepted. Check it in Vercel.`, 0);
    if (status === 429) throw new PromptWriterError(`${name} is busy. Try again in a moment.`, 0);
    if (status === 404 || /voice|model/i.test(code)) throw new PromptWriterError(`${name} no longer offers this voice. Choose another voice.`, 0);
    throw new PromptWriterError(`${name} is unavailable right now. Try again.`, 0);
  }
  const ms = mp3Ms(audio);
  if (ms < 200) throw new PromptWriterError("The voice clip came back empty. Try again.", null);
  return { audio, ms };
}

/** The connected voice service, or null when no key is set. */
export function cohostSpeaker(): Speaker | null {
  const elevenLabs = process.env.ELEVENLABS_API_KEY?.trim(), openAi = process.env.OPENAI_API_KEY?.trim();
  if (elevenLabs) return {
    provider: "ElevenLabs",
    costMicros: (text) => text.length * 80,
    async speak(text, voice, speed, allow) {
      await keepMembersOut(text, allow);
      const { id, stability, style } = ELEVENLABS[voice];
      return request("ElevenLabs", `https://api.elevenlabs.io/v1/text-to-speech/${id}?output_format=mp3_44100_128`, { "xi-api-key": elevenLabs },
        { text, model_id: "eleven_multilingual_v2", voice_settings: { stability, similarity_boost: 0.75, style, use_speaker_boost: true, speed } });
    },
  };
  if (openAi) return {
    provider: "OpenAI",
    costMicros: (text) => text.length * 20,
    async speak(text, voice, speed, allow) {
      await keepMembersOut(text, allow);
      return request("OpenAI", "https://api.openai.com/v1/audio/speech", { Authorization: `Bearer ${openAi}` },
        { model: "gpt-4o-mini-tts", input: text, response_format: "mp3", speed, ...OPENAI[voice] });
    },
  };
  return null;
}
