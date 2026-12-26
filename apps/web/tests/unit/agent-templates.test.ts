import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PURPOSES, TOOL_CATALOGUE } from '@/lib/domain/ai/agents';
import { AGENT_TEMPLATES, agentTemplate, draftFromTemplate } from '@/lib/domain/ai/templates';
import { AGENT_LANGUAGES, clock, voiceTestBlockers } from '@/lib/domain/ai/voice';

const receptionist = agentTemplate('receptionist')!;
const alex = () => draftFromTemplate(receptionist, {
  name: 'Alex',
  business: 'GildOps',
  about: 'GildOps helps businesses set up AI receptionists, website chat assistants and workflow automations.',
  contact: 'Dominic',
});

describe('agent templates', () => {
  it('offers the seven starting points, each with its own stable key', () => {
    expect(AGENT_TEMPLATES.map((template) => template.name)).toEqual(['Internal Assistant', 'Receptionist', 'Customer Service', 'Sales Representative', 'Finance Assistant', 'Developer', 'Blank Agent']);
    expect(new Set(AGENT_TEMPLATES.map((template) => template.key)).size).toBe(7);
  });

  it('names no business, and only purposes and tools that exist', () => {
    const tools = TOOL_CATALOGUE.map((tool) => tool.key);
    for (const template of AGENT_TEMPLATES) {
      expect(JSON.stringify(template), template.key).not.toMatch(/GildOps|Dominic|Alex/);
      expect(PURPOSES as readonly string[]).toContain(template.purpose);
      for (const tool of template.suggestedTools) expect(tools).toContain(tool);
    }
  });

  it('fills every placeholder, grants no tool and records where the draft came from', () => {
    for (const template of AGENT_TEMPLATES) {
      const draft = draftFromTemplate(template, { name: 'Sam' });
      expect(JSON.stringify(draft), template.key).not.toContain('{{');
      expect(draft.configuration).toMatchObject({ tools: [], policy: 'read_only', template: { key: template.key, version: template.version } });
    }
  });

  it('makes the receptionist asked for', () => {
    const draft = alex();
    expect(draft.name).toBe('Alex');
    expect(draft.configuration.voice).toMatchObject({
      language: 'en',
      maxTestSeconds: 180,
      greeting: "Thanks for calling GildOps. I'm Alex, the AI receptionist. This is a test, so please use made-up details. How can I help?",
    });
    expect(draft.configuration.tone).toBe('Warm, professional, natural and conversational.');
    expect(draft.configuration.escalation).toContain('Dominic');
    expect(draft.configuration.voice?.greetings?.['fr-CA']).toContain('GildOps');
  });

  it('gives each business its own words and leaves the template as it was', () => {
    const before = JSON.stringify(receptionist);
    const first = alex();
    first.configuration.voice!.greeting = 'Changed';
    first.configuration.identity = 'Changed';
    const second = draftFromTemplate(receptionist, { name: 'Robin', business: 'Harbour Plumbing', about: 'We fix boilers.', contact: 'Lee' });
    expect(second.configuration.identity).toBe('You are Robin, the AI receptionist for Harbour Plumbing.');
    expect(JSON.stringify(second)).not.toMatch(/GildOps|Alex|Changed/);
    expect(JSON.stringify(receptionist)).toBe(before);
  });

  it('does not fill a placeholder that a person typed', () => {
    const draft = draftFromTemplate(receptionist, { name: 'Alex', business: '{{contact}} & Co', contact: 'Lee' });
    expect(draft.configuration.identity).toBe('You are Alex, the AI receptionist for {{contact}} & Co.');
  });
});

describe('an agent’s voice', () => {
  it('offers exactly the languages the API can speak', () => {
    const source = readFileSync(join(__dirname, '..', '..', '..', 'api', 'app', 'ai', 'voice_agents.py'), 'utf8');
    const languages = source.slice(source.indexOf('LANGUAGES = {'), source.indexOf('# Not editable'));
    expect([...languages.matchAll(/^ {4}"([^"]+)": \("[a-z]+", "([^"]+)"\)/gm)].map(([, key, label]) => [key, label])).toEqual(Object.entries(AGENT_LANGUAGES));
  });

  it('says what a draft still needs before it can be tested', () => {
    const { instructions, configuration } = alex();
    expect(voiceTestBlockers({ instructions, configuration })).toEqual(['Choose a voice.']);
    const chosen = { ...configuration, voice: { ...configuration.voice, voiceId: 'v1', additionalLanguages: ['fr-CA' as const] } };
    expect(voiceTestBlockers({ instructions, configuration: chosen })).toEqual([]);
    expect(voiceTestBlockers({ instructions, configuration: chosen, languages: ['en'] })).toEqual(['Remove Canadian French. The voice model does not speak it.']);
    expect(voiceTestBlockers({ instructions: ' ', configuration: {} })).toHaveLength(3);
  });

  it('reads seconds as a clock', () => {
    expect([clock(0), clock(7.9), clock(180)]).toEqual(['0:00', '0:07', '3:00']);
  });
});
