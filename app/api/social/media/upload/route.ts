import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { ApiError, authRequired, handleError, readJson } from '@/lib/http';
import { managedAccount, managesSirWilliam } from '@/lib/executive/manager';
import { requireExecutive } from '@/lib/executive/profile';
import { reserveUpload, reservedUpload } from '@/lib/social-storage';
import { executiveUploadProblem } from '@/lib/social-upload';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UPLOAD_MS = 2 * 60 * 60 * 1000;

/* Step 1: a signed-in member says what they want to upload and gets a name for it. */
export async function PUT(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    // A file for the profile someone manages belongs to that profile's account.
    const managed = data.purpose === 'managed-executive' ? await managedAccount(user) : null;
    const executive = Boolean(managed) || data.purpose === 'executive';
    if (executive && !managed) await requireExecutive(user);
    return NextResponse.json(await reserveUpload(Number((managed || user).id), String(data.type || ''), Number(data.bytes), executive ? executiveUploadProblem : undefined), { status: 201 });
  } catch (error) { return handleError(error); }
}

/* Step 2: the store's upload code asks for a pass, good for that one name, type and size. */
export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const body = await readJson(request) as unknown as HandleUploadBody;
    if (body.type !== 'blob.generate-client-token') throw new ApiError('Unsupported request.', 400);
    return NextResponse.json(await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async pathname => {
        const file = await reservedUpload(Number(user.id), pathname)
          || (await managesSirWilliam(user) ? await reservedUpload(Number((await managedAccount(user)).id), pathname) : null);
        if (!file) throw new ApiError('This upload is no longer available. Choose the file again.', 409);
        return { allowedContentTypes: [file.mime], maximumSizeInBytes: Number(file.bytes), validUntil: Date.now() + UPLOAD_MS, addRandomSuffix: false, allowOverwrite: false };
      }
    }));
  } catch (error) { return handleError(error); }
}
