'use client';

import Link from 'next/link';
import { useActionState, useId, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { FormField } from '@/components/controls/form';
import { ErrorText, TextArea, TextInput } from '@/components/controls/inputs';
import { useUnsavedChanges } from '@/components/controls/use-unsaved-changes';
import { MarkdownDocument } from '@/components/display/markdown-document';
import { Card } from '@/components/surfaces/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cx, FOCUS_RING } from '@/components/class-names';
import { parseMarkdown } from '@/lib/markdown/document';
import {
  createKnowledgeArticleAction,
  publishKnowledgeDraftAction,
  saveKnowledgeDraftAction,
  type KnowledgeActionState,
} from './actions';

type Text = { title: string; summary: string; category: string; body: string; changeNote: string };

/**
 * Writing a Knowledge article (ADR-069): title, summary, category and a Markdown body, with a
 * preview drawn by the same renderer readers see. Save draft keeps it from readers; Publish makes
 * this text what members read. Every save names the version it started from, so when someone else
 * saved first the change is refused and what was typed stays here to copy. Leaving with unsaved
 * changes asks first.
 */
export function KnowledgeArticleEditor({
  organizationId,
  articleId,
  version: initialVersion,
  initial,
  mayPublish,
  publishedBefore,
  cancelHref,
}: {
  organizationId: string;
  /** Absent for a new article, which is created by its first save. */
  articleId?: string;
  version?: number;
  initial: Text;
  mayPublish: boolean;
  /** The article has a published revision, so this draft will replace what members read. */
  publishedBefore: boolean;
  cancelHref: string;
}) {
  const id = useId();
  const [text, setText] = useState<Text>(initial);
  const [baseline, setBaseline] = useState<Text>(initial);
  const [version, setVersion] = useState(initialVersion ?? 0);
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const dirty = JSON.stringify(text) !== JSON.stringify(baseline);
  useUnsavedChanges(dirty);

  const command = articleId ? saveKnowledgeDraftAction : createKnowledgeArticleAction;
  const [saved, save, saving] = useActionState<KnowledgeActionState, FormData>(async (previous, form) => {
    const result = await command(previous, form);
    // A save that went through moves the baseline to exactly what was sent, and the version on.
    if (!result.error && result.version !== undefined) {
      setVersion(result.version);
      setBaseline({
        title: String(form.get('title') ?? ''), summary: String(form.get('summary') ?? ''), category: String(form.get('category') ?? ''),
        body: String(form.get('body') ?? ''), changeNote: String(form.get('changeNote') ?? ''),
      });
      toast.success('Draft saved.');
    }
    return result;
  }, { error: null });
  const [published, publish, publishing] = useActionState<KnowledgeActionState, FormData>(publishKnowledgeDraftAction, { error: null });
  const pending = saving || publishing;

  const blocks = useMemo(() => parseMarkdown(text.body), [text.body]);
  const error = saved.error ?? published.error;
  const stale = Boolean(saved.stale || published.stale);
  const set = (key: keyof Text) => (event: { target: { value: string } }) => setText({ ...text, [key]: event.target.value });
  const preventEmpty = text.title.trim().length === 0;

  return (
    <form action={save} className="flex flex-col gap-4">
      <input type="hidden" name="organizationId" value={organizationId} />
      {articleId ? <input type="hidden" name="articleId" value={articleId} /> : null}
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="unsaved" value={dirty ? '1' : '0'} />

      {error ? (
        <div role="alert" className="flex flex-col gap-1">
          <ErrorText>{error}</ErrorText>
          {stale && articleId ? (
            // A full load, so the editor starts again from what is saved now.
            <a href={`/organizations/${organizationId}/library/knowledge/${articleId}/edit`} className={cx('self-start text-sm text-accent-text hover:underline', FOCUS_RING)}>
              Reload the latest version
            </a>
          ) : null}
        </div>
      ) : null}

      <Card className="flex flex-col gap-4">
        <FormField id={`${id}-title`} label="Title">
          {(props) => <TextInput {...props} name="title" required maxLength={200} value={text.title} onChange={set('title')} />}
        </FormField>
        <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
          <FormField id={`${id}-summary`} label="Summary" optional>
            {(props) => <TextInput {...props} name="summary" maxLength={500} value={text.summary} onChange={set('summary')} />}
          </FormField>
          <FormField id={`${id}-category`} label="Category" optional>
            {(props) => <TextInput {...props} name="category" maxLength={80} value={text.category} onChange={set('category')} />}
          </FormField>
        </div>
      </Card>

      <Card className="flex flex-col gap-3">
        <Tabs value={mode} onValueChange={(next) => setMode(next === 'preview' ? 'preview' : 'write')}>
          <TabsList aria-label="Article body">
            <TabsTrigger value="write">Write</TabsTrigger>
            <TabsTrigger value="preview">Preview</TabsTrigger>
          </TabsList>
        </Tabs>
        {mode === 'write' ? (
          <FormField id={`${id}-body`} label="Body" hint="## Heading, 1. numbered step, - bullet, **bold**, [link](https://…)">
            {(props) => <TextArea {...props} name="body" rows={22} maxLength={200000} value={text.body} onChange={set('body')} className="min-h-[24rem] font-mono text-sm leading-relaxed" />}
          </FormField>
        ) : (
          <>
            <input type="hidden" name="body" value={text.body} />
            <div aria-label="Preview" role="region" className="min-h-[24rem]">
              {blocks.length ? <MarkdownDocument blocks={blocks} /> : <p className="text-sm text-muted">Nothing to preview yet.</p>}
            </div>
          </>
        )}
        {articleId && publishedBefore ? (
          <FormField id={`${id}-note`} label="Change note" optional>
            {(props) => <TextInput {...props} name="changeNote" maxLength={500} value={text.changeNote} onChange={set('changeNote')} />}
          </FormField>
        ) : <input type="hidden" name="changeNote" value={text.changeNote} />}
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" tone={mayPublish && articleId ? 'secondary' : 'primary'} disabled={pending || preventEmpty || (!dirty && Boolean(articleId))}>
          {saving ? 'Saving…' : 'Save draft'}
        </Button>
        {mayPublish && articleId ? (
          <Button type="submit" formAction={publish} disabled={pending || preventEmpty}>
            {publishing ? 'Publishing…' : 'Publish'}
          </Button>
        ) : null}
        <Link href={cancelHref} className={cx('text-sm text-accent-text hover:underline', FOCUS_RING)}>{dirty ? 'Cancel' : 'Close'}</Link>
        {dirty ? <span role="status" className="text-sm text-muted">Unsaved changes</span> : null}
      </div>
    </form>
  );
}
