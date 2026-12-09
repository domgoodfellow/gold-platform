# `apps/web/components/ui`

Generic source-owned UI primitives and low-level building blocks adapted from shadcn/Radix.

It is the bottom reusable UI layer.

## May know about

- HTML;
- React;
- Radix;
- focus and keyboard behavior;
- generic interaction state;
- generic responsive mechanics;
- generic semantic styling;
- GildOps theme tokens/accessibility conventions, through `@/lib/design-system`.

## Must not know about

- Organizations;
- Customers;
- Work Items;
- Finance;
- Communications;
- Providers;
- workspaces;
- application routes;
- authorization;
- tenant entitlements;
- database reads;
- business rules.

A file here imports only its siblings (`./button`), `@/lib/design-system` and outside libraries. `tests/architecture/static/feature-ownership-boundary.test.ts` enforces this.

Import primitives one file at a time:

```text
@/components/ui/<name>
```

Do not introduce one giant barrel merely for shorter imports.

## Composition direction

```text
apps/web/components/ui
↑
apps/web/components
↑
apps/web/features
↑
apps/web/app
```

This is responsibility direction, not a requirement that every primitive be wrapped at every intermediate layer.

A feature may use a generic primitive directly when no stable shared GildOps semantic component exists.

New shadcn components are added with the shadcn CLI from `apps/web` (`components.json` points it here).

See:

- `docs/architecture.md`
- `docs/ui-system.md`
