/** SQL: whether the account in `column` is suspended. Its posts, comments and chat are hidden until it is lifted. */
export const suspendedAccount = (column: string) => `EXISTS (SELECT 1 FROM identity_users si WHERE si.legacy_user_id=${column} AND si.account_status='suspended')`;

/** SQL: whether the viewer and the account in `column` have blocked each other, either way. Takes the viewer's id twice. */
export const blockedPair = (column: string) => `EXISTS (SELECT 1 FROM blocks bp WHERE (bp.user_id=? AND bp.blocked_id=${column}) OR (bp.blocked_id=? AND bp.user_id=${column}))`;

/* The accounts our own tests made before launch. They stay in the database; the live site just never shows them.
   On a developer's computer they show, because the local sign-in uses one of them. */
const TEST_HANDLES = process.env.NODE_ENV === 'production' ? ['local_test_admin', 'owner_1797655084391175', 'viewer_1797655084391175'] : [];

/** SQL: whether the account in `column` is not a real member: a simulated account left over from before launch
    (users.is_automated) or one of our test accounts. What it did is left out of what members see and of every public count. */
export const testAccount = (column: string) => `EXISTS (SELECT 1 FROM users su WHERE su.id=${column} AND (CAST(su.is_automated AS INTEGER)=1${TEST_HANDLES.length ? ` OR LOWER(su.handle) IN (${TEST_HANDLES.map(handle => `'${handle}'`).join(',')})` : ''}))`;

/** SQL: whether the account in `column` is kept out of everything members see: suspended, or not a real member. */
export const hiddenAccount = (column: string) => `(${suspendedAccount(column)} OR ${testAccount(column)})`;
