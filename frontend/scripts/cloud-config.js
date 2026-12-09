// The Supabase project the notes page syncs games to (云同步). The publishable key is meant to be public:
// what a signed-in user may read or write is decided by the table's row-level security
// (supabase/migrations/). backend/server.js reads SUPABASE_URL from this file to allow it in the CSP's
// connect-src, so keep it a plain string literal on one line.
export const SUPABASE_URL = "https://njgcbpadnunvonouatiy.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_4Tk-nkSP0fBjRUTwmBlT5w_GR1_RFoL";
