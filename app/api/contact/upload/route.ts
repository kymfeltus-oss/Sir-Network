import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { NextResponse } from 'next/server';
import { bookedAttachment, reserveAttachment } from '@/lib/contact';
import { ApiError, handleError, readJson } from '@/lib/http';
import { enforcePrivateRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UPLOAD_MS = 60 * 60 * 1000;

/* Attachments for the contact form, sent straight to the file store like Social media. Neither step looks at who is
   signed in, so an anonymous attachment cannot be tied to an account. */

/* Step 1: the type and size of the file, answered with a name for it. */
export async function PUT(request: Request) {
  try {
    enforcePrivateRateLimit(request, 'contact-upload', 6);
    const data = await readJson(request);
    return NextResponse.json(await reserveAttachment(String(data.type || ''), Number(data.bytes)), { status: 201 });
  } catch (error) { return handleError(error); }
}

/* Step 2: the store's upload code asks for a pass, good for that one name, type and size. */
export async function POST(request: Request) {
  try {
    const body = await readJson(request) as unknown as HandleUploadBody;
    if (body.type !== 'blob.generate-client-token') throw new ApiError('Unsupported request.', 400);
    return NextResponse.json(await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async pathname => {
        const file = await bookedAttachment(pathname);
        if (!file) throw new ApiError('This upload is no longer available. Choose the file again.', 409);
        return { allowedContentTypes: [file.mime], maximumSizeInBytes: Number(file.bytes), validUntil: Date.now() + UPLOAD_MS, addRandomSuffix: false, allowOverwrite: false };
      }
    }));
  } catch (error) { return handleError(error); }
}
