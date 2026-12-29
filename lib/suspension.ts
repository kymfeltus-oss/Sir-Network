/** SQL: whether the account in `column` is suspended. Its posts, comments and chat are hidden until it is lifted. */
export const suspendedAccount = (column: string) => `EXISTS (SELECT 1 FROM identity_users si WHERE si.legacy_user_id=${column} AND si.account_status='suspended')`;

/** The youngest anyone here may be. The Terms, the Privacy Policy and sign-up say the same number. */
export const MINIMUM_AGE = 18;

/**
 * SQL: whether the account in `column` belongs to someone under 18, by the birth date on file or, without one, the birth
 * year. Such an account is on hold: it cannot be used and is not shown, and nothing in it is changed or deleted. It opens
 * by itself on the 18th birthday. An account with neither is not known to be under age and is left alone.
 */
export const underageAccount = (column: string) => {
  const today = new Date(), year = today.getUTCFullYear() - MINIMUM_AGE;
  const latest = `${year}-${today.toISOString().slice(5, 10)}`;
  return `EXISTS (SELECT 1 FROM users au LEFT JOIN identity_users ai ON ai.legacy_user_id=au.id WHERE au.id=${column} AND (ai.date_of_birth>'${latest}' OR (ai.date_of_birth IS NULL AND au.birth_year>${year})))`;
};

/** SQL: whether the viewer and the account in `column` have blocked each other, either way. Takes the viewer's id twice. */
export const blockedPair = (column: string) => `EXISTS (SELECT 1 FROM blocks bp WHERE (bp.user_id=? AND bp.blocked_id=${column}) OR (bp.blocked_id=? AND bp.user_id=${column}))`;

/* The accounts our own tests made before launch. They stay in the database; the live site just never shows them.
   On a developer's computer they show, because the local sign-in uses one of them. */
const TEST_HANDLES = process.env.NODE_ENV === 'production' ? ['local_test_admin', 'owner_1797655084391175', 'viewer_1797655084391175'] : [];

/** SQL: whether the account in `column` is not a real member: a simulated account left over from before launch
    (users.is_automated) or one of our test accounts. What it did is left out of what members see and of every public count. */
export const testAccount = (column: string) => `EXISTS (SELECT 1 FROM users su WHERE su.id=${column} AND (CAST(su.is_automated AS INTEGER)=1${TEST_HANDLES.length ? ` OR LOWER(su.handle) IN (${TEST_HANDLES.map(handle => `'${handle}'`).join(',')})` : ''}))`;

/** SQL: whether the account in `column` is kept out of everything members see: suspended, under 18, or not a real member. */
export const hiddenAccount = (column: string) => `(${suspendedAccount(column)} OR ${underageAccount(column)} OR ${testAccount(column)})`;
