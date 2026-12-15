export type ParsedVmixState = {
  version: string | null;
  streaming: boolean;
  recording: boolean;
  activeInput: number | null;
  previewInput: number | null;
  inputCount: number | null;
  masterMeterF1: number | null;
  masterMeterF2: number | null;
};

function readTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, "i"));
  return match?.[1]?.trim() ?? null;
}

function readBoolTag(xml: string, tag: string): boolean {
  const value = readTag(xml, tag);
  return value?.toLowerCase() === "true";
}

function readNumberTag(xml: string, tag: string): number | null {
  const value = readTag(xml, tag);
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function readAttribute(xml: string, attribute: string): number | null {
  const match = xml.match(new RegExp(`\\b${attribute}\\s*=\\s*["']([^"']+)["']`, "i"));
  if (!match) return null;
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

function readMeter(xml: string, meter: "meterF1" | "meterF2"): number | null {
  const master = xml.match(/<master\b[^>]*>/i)?.[0] ?? "";
  return readAttribute(master, meter) ?? readNumberTag(xml, meter);
}

/** Lightweight XML parse for vMix state endpoint (no external XML lib). */
export function parseVmixStateXml(xml: string): ParsedVmixState {
  const inputMatches = xml.match(/<input[\s>]/gi);
  return {
    version: readTag(xml, "version"),
    streaming: readBoolTag(xml, "streaming"),
    recording: readBoolTag(xml, "recording"),
    activeInput: readNumberTag(xml, "active"),
    previewInput: readNumberTag(xml, "preview"),
    inputCount: inputMatches?.length ?? null,
    masterMeterF1: readMeter(xml, "meterF1"),
    masterMeterF2: readMeter(xml, "meterF2"),
  };
}

export function isValidVmixStateXml(xml: string): boolean {
  const lower = xml.toLowerCase();
  return lower.includes("<vmix") || lower.includes("<version") || lower.includes("<inputs");
}
