'use server';

import { redirect } from 'next/navigation';
import { getDb } from '@/lib/db/server';
import { signInWithGoogle } from '@/lib/domain/identity/credentials';
import { requestOrigin } from '@/lib/route/origin';
import { storePendingReturn } from '@/lib/route/pending-return';
import { RETURN_PARAM } from '@/lib/route/return-path';

/**
 * Shared by both the log-in and sign-up screens: Supabase treats a Google sign-in as create-or-
 * log-in, so there is exactly one action rather than one per screen. The page's return address
 * waits in a short-lived cookie for `/auth/callback`, which Google's redirect reaches.
 */
export async function signInWithGoogleAction(formData: FormData): Promise<void> {
  await storePendingReturn(formData.get(RETURN_PARAM));
  const db = await getDb();
  const origin = await requestOrigin();

  const url = await signInWithGoogle(db, { redirectTo: `${origin}/auth/callback` });

  redirect(url);
}
