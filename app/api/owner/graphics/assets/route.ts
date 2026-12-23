import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { recordingStorageReady } from "@/lib/live/recordings";
import { ASSET_MAX_BYTES, assetName, assetType } from "@/lib/owner/graphics-assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UPLOAD_MS = 60 * 60 * 1000;

/* Gives a signed-in owner's browser a pass to upload one picture or video straight to the private store, for that one
   name only. A name is used once: no overwrite. */
export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  if (!recordingStorageReady()) return NextResponse.json({ success: false, error: "File storage is not connected." }, { status: 503 });
  try {
    const body = await request.json() as HandleUploadBody;
    if (body.type !== "blob.generate-client-token") return NextResponse.json({ success: false, error: "Unsupported request." }, { status: 400 });
    return NextResponse.json(await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const type = assetType(assetName(pathname));
        if (!type) throw new Error("Unsupported file name.");
        return { allowedContentTypes: [type], maximumSizeInBytes: ASSET_MAX_BYTES, validUntil: Date.now() + UPLOAD_MS, addRandomSuffix: false, allowOverwrite: false };
      },
    }));
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "The upload could not start." }, { status: 400 });
  }
}
