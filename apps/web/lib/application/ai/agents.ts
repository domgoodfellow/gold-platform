import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { saveAgentDraft } from '@/lib/domain/ai/commands';
import { agentTemplate, draftFromTemplate, type TemplateAnswers } from '@/lib/domain/ai/templates';

/** A new draft owned by the business, begun from a template. The database decides who may. */
export async function createAgentFromTemplate(db: Db, organizationId: string, input: { template: string; answers: TemplateAnswers }): Promise<string> {
  const template = agentTemplate(input.template);
  if (!template) throw new DomainError('Choose a template.', 'ai.template_unknown');
  if (!input.answers.name.trim()) throw new DomainError('Name the agent.', 'ai.name_required');
  const draft = draftFromTemplate(template, input.answers);
  const { data, error } = await saveAgentDraft(db, organizationId, { id: null, ...draft, configuration: draft.configuration as never, draft: null });
  if (error) throw fromDatabaseError(error, 'ai.create_failed');
  return data;
}
