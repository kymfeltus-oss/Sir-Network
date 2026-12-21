import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { authRequired, handleError } from '@/lib/http';
import { createSocietyMedia, defaultSociety, requireSocietyCreator, societyViewerContext } from '@/lib/society';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const society = await defaultSociety();
    requireSocietyCreator(await societyViewerContext(request, user, society.id));
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) throw new Error('Media file required.');
    return NextResponse.json(await createSocietyMedia(user, file), { status:201 });
  } catch (error) { return handleError(error); }
}
