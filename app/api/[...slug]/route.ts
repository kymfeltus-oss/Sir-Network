import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

function deferred(request: Request) {
  const path = new URL(request.url).pathname;
  return NextResponse.json({
    detail: 'This API route is mapped but deferred during the Next.js migration.',
    route: path,
    migration_status: 'deferred'
  }, { status: 501 });
}

export const GET = deferred;
export const POST = deferred;
export const PUT = deferred;
export const PATCH = deferred;
export const DELETE = deferred;
