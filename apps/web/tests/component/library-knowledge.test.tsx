// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { KnowledgeSources } from '@/features/library/knowledge-sources';
import { TemplateOwners } from '@/features/library/template-owners';

afterEach(cleanup);

/** Library owns the list of knowledge sources; each agent's own Knowledge section owns assignment. */
describe('Library knowledge sources', () => {
  it('lists each source with the agents that use it, linking to their assignment', () => {
    render(<KnowledgeSources organizationId="org" sources={[
      { id: 's1', label: 'Website s1', published: true, agents: [{ id: 'a1', name: 'Front desk' }, { id: 'a2', name: 'After hours' }] },
      { id: 's2', label: 'Website s2', published: false, agents: [] },
    ]} />);
    const first = screen.getByRole('link', { name: 'Website s1' }).closest('li')!;
    expect(within(first).getByRole('link', { name: 'Front desk' })).toHaveAttribute('href', '/organizations/org/ai/agents/a1?section=knowledge');
    expect(within(first).getByRole('link', { name: 'After hours' })).toHaveAttribute('href', '/organizations/org/ai/agents/a2?section=knowledge');
    expect(within(first).getByText('Published')).toBeInTheDocument();
    const second = screen.getByRole('link', { name: 'Website s2' }).closest('li')!;
    expect(within(second).getByText('Not used by any agent')).toBeInTheDocument();
    expect(within(second).getByText('Not published')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Agents' })).toHaveAttribute('href', '/organizations/org/ai/agents');
  });

  it('says what to do when there is nothing an agent can answer from yet', () => {
    render(<KnowledgeSources organizationId="org" sources={[]} />);
    expect(screen.getByText('Publish a website in Studio before agents can answer from it.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Website' })).toHaveAttribute('href', '/organizations/org/studio/website');
  });
});

/** Library → Templates points to each owner's own templates; it holds none itself. */
describe('Library template owners', () => {
  it('links each kind of template to the workspace page that keeps it', () => {
    render(<TemplateOwners owners={[
      { key: 'message-templates', label: 'Message templates', owner: 'Automations', href: '/organizations/org/automations/messages' },
      { key: 'checklist-steps', label: 'Checklist steps by work type', owner: 'Work', href: '/organizations/org/work/configuration' },
    ]} />);
    const list = screen.getByRole('list', { name: 'Templates' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByRole('link', { name: 'Message templates' })).toHaveAttribute('href', '/organizations/org/automations/messages');
    expect(within(list).getByRole('link', { name: 'Checklist steps by work type' }).closest('li')).toHaveTextContent('Work');
  });
});
