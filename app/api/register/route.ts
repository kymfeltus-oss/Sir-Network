/* The sign-up address used before /api/auth/signup. It is gone for good, which 410 tells old pages and search engines. */
const gone = () => Response.json({ detail: 'This address has been retired. Create an account at /account.' }, { status: 410 });

export const GET = gone;
export const POST = gone;
export const PUT = gone;
export const PATCH = gone;
export const DELETE = gone;
