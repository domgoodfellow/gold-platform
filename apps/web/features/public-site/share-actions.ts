'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db/server';
import { DomainError } from '@/lib/domain/errors';
import { answerShare } from '@/lib/domain/public-site/public-site';

export type ShareAnswerState = { error: string | null; answered?: boolean };

/** The answer of whoever holds the link. The token is checked again by the database, with the version they were looking at. */
export async function answerShareAction(_state: ShareAnswerState, formData: FormData): Promise<ShareAnswerState> {
  const token = String(formData.get('token') ?? '');
  try {
    await answerShare(await getDb(), {
      token, revisionId: String(formData.get('revisionId') ?? ''), response: formData.get('response') === 'approved' ? 'approved' : 'changes_requested',
      name: String(formData.get('name') ?? ''), note: String(formData.get('note') ?? ''),
    });
  } catch (error) {
    return { error: error instanceof DomainError ? error.message : 'Your answer was not sent. Try again.' };
  }
  revalidatePath(`/shared/${token}`, 'layout');
  return { error: null, answered: true };
}
