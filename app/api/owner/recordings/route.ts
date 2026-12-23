import { NextResponse } from "next/server";
import { ApiError, handleError } from "@/lib/http";
import { ownerResponse, requireOwner } from "@/lib/live/auth";
import { createLiveCatalogVideo, listLiveCatalogVideos } from "@/lib/live/catalog";
import { catalogMediaUrl } from "@/lib/live/catalog-media";
import { isRecordingId, recordingUrl } from "@/lib/live/recording-url";
import { recordingStorageReady, registerRecording } from "@/lib/live/recordings";
import { audit } from "@/lib/sir";
import { createMedia } from "@/lib/social";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_THUMBNAIL_BYTES = 1024 * 1024;

/* GET: whether videos can be stored.
   POST (form data, after the upload): `id`, `extension`, `minTierRank` record the file and return its address. With
   `title` it is also published to the video library, using `durationLabel` and the `thumbnail` picture. */
export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  return NextResponse.json({ ready: recordingStorageReady() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    if (!recordingStorageReady()) throw new ApiError("Video storage is not connected.", 503);
    const form = await request.formData();
    const id = form.get("id");
    const extension = form.get("extension");
    const minTierRank = Number(form.get("minTierRank") ?? 0);
    if (!isRecordingId(id) || (extension !== "mp4" && extension !== "webm")) throw new ApiError("Unsupported video.", 400);
    if (!Number.isInteger(minTierRank) || minTierRank < 0 || minTierRank > 3) throw new ApiError("Choose who can watch.", 400);
    const title = String(form.get("title") ?? "").trim();
    const url = await registerRecording(id, extension, minTierRank, auth.user.id);
    if (!title) return NextResponse.json({ url }, { status: 201 });

    // Pressing Publish again after a dropped answer must not add the video twice.
    const existing = (await listLiveCatalogVideos({ includeDrafts: true })).find((item) => item.playbackUrl === recordingUrl(id));
    if (existing) return NextResponse.json({ url, item: existing });
    const picture = form.get("thumbnail");
    let thumbnailUrl = "";
    if (picture instanceof File && picture.type === "image/jpeg" && picture.size > 0 && picture.size <= MAX_THUMBNAIL_BYTES) {
      thumbnailUrl = catalogMediaUrl((await createMedia(auth.user, picture)).id);
    }
    const item = await createLiveCatalogVideo({ title, category: "Live replays", description: "", source: url, durationLabel: String(form.get("durationLabel") ?? ""), thumbnailUrl, status: "active", createdBy: auth.user.id });
    await audit(auth.user, "live_catalog.publish_recording", item.id);
    return NextResponse.json({ url, item }, { status: 201 });
  } catch (error) {
    return handleError(error);
  }
}
