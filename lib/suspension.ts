/** SQL: whether the account in `column` is suspended. Its posts, comments and chat are hidden until it is lifted. */
export const suspendedAccount = (column: string) => `EXISTS (SELECT 1 FROM identity_users si WHERE si.legacy_user_id=${column} AND si.account_status='suspended')`;

/** SQL: whether the viewer and the account in `column` have blocked each other, either way. Takes the viewer's id twice. */
export const blockedPair = (column: string) => `EXISTS (SELECT 1 FROM blocks bp WHERE (bp.user_id=? AND bp.blocked_id=${column}) OR (bp.blocked_id=? AND bp.user_id=${column}))`;
