/** SQL: whether the account in `column` is suspended. Its posts, comments and chat are hidden until it is lifted. */
export const suspendedAccount = (column: string) => `EXISTS (SELECT 1 FROM identity_users si WHERE si.legacy_user_id=${column} AND si.account_status='suspended')`;

/** SQL: whether the viewer and the account in `column` have blocked each other, either way. Takes the viewer's id twice. */
export const blockedPair = (column: string) => `EXISTS (SELECT 1 FROM blocks bp WHERE (bp.user_id=? AND bp.blocked_id=${column}) OR (bp.blocked_id=? AND bp.user_id=${column}))`;

/** SQL: whether the account in `column` is kept out of everything members see: suspended, or a simulated account left over
    from before launch (users.is_automated). The app no longer makes those; scripts/simulated-accounts.mjs deletes them. */
export const hiddenAccount = (column: string) => `(${suspendedAccount(column)} OR EXISTS (SELECT 1 FROM users su WHERE su.id=${column} AND CAST(su.is_automated AS INTEGER)=1))`;
