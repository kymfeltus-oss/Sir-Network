import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { RECORDING_TYPES, parseRecordingPathname } from "@/lib/live/recording-url";
import { readRecording, recordingStorageReady } from "@/lib/live/recordings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 20 * 1024 ** 3;
const UPLOAD_MS = 12 * 60 * 60 * 1000;

/* Gives a signed-in owner's browser a pass to upload one video straight to the private store, for that one name only. */
export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  if (!recordingStorageReady()) return NextResponse.json({ error: "Video storage is not connected." }, { status: 503 });
  try {
    const body = await request.json() as HandleUploadBody;
    if (body.type !== "blob.generate-client-token") return NextResponse.json({ error: "Unsupported request." }, { status: 400 });
    return NextResponse.json(await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const file = parseRecordingPathname(pathname);
        if (!file) throw new Error("Unsupported file name.");
        if (await readRecording(file.id)) throw new Error("This video is already in the library.");
        // A second try after a dropped upload replaces the unfinished file.
        return { allowedContentTypes: [RECORDING_TYPES[file.extension]], maximumSizeInBytes: MAX_BYTES, validUntil: Date.now() + UPLOAD_MS, addRandomSuffix: false, allowOverwrite: true };
      },
    }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The upload could not start." }, { status: 400 });
  }
}
