-- Knowledge revision history reads the revision-number unique index.
--
-- `20261221100000_organization_knowledge_articles` created two indexes on the same key of
-- `knowledge_article_revisions`, (organization_id, article_id, revision_number):
--
--   * the index behind the constraint `unique (organization_id, article_id, revision_number)`,
--     which keeps two revisions of one article from sharing a number; and
--   * `knowledge_article_revisions_history`, a plain index on the same columns with
--     revision_number descending, meant for listing an article's history newest first.
--
-- A B-tree index is read in either direction, so the unique index already answers the history
-- list (an index scan backward), the next revision number (`max(revision_number) + 1`, an
-- index-only scan backward) and the cascade from `knowledge_articles` on
-- (organization_id, article_id), its leading columns. The second index only doubled the write
-- cost of every revision. No constraint or foreign key uses it; uniqueness, the primary key, the
-- `unique (id)` key and every foreign key keep their own indexes.

drop index public.knowledge_article_revisions_history;
