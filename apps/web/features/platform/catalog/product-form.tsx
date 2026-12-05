'use client';

import { toast } from 'sonner';
import { useActionState, useEffect } from 'react';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel, TextInput } from '@/components/controls/inputs';
import type { Product } from '@/lib/domain/commercial/catalogue';
import { updateProductAction, type ProductState } from '@/app/organizations/[organizationId]/administration/developer/products/line-items/actions';
import { SelectField } from '@/components/controls/select-field';

const PRODUCT_INITIAL: ProductState = { error: null, updated: false };

/**
 * A product's own edit form, on its own record page — not a `<details>` popover floating over
 * a data table row. The fields are unchanged from the popover this replaces; only where they
 * live changed.
 */
export function ProductForm({ product }: { product: Product }) {
  const [state, action, pending] = useActionState(updateProductAction, PRODUCT_INITIAL);
  useEffect(() => { if (state.updated) toast.success('Item saved.'); }, [state]);

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="productKey" value={product.key} />

      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor="label">Label</FieldLabel>
        <TextInput
          id="label"
          name="label"
          required
          maxLength={120}
          defaultValue={product.label}
        />
      </div>

      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor="description">Description</FieldLabel>
        <TextInput
          id="description"
          name="description"
          maxLength={500}
          defaultValue={product.description}
          placeholder="Description"
        />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex flex-1 flex-col gap-1">
          <FieldLabel htmlFor="saleStatus">Sale state</FieldLabel>
          <SelectField id="saleStatus" name="saleStatus" defaultValue={product.saleStatus} options={[{ value: 'active', label: 'Active' }, { value: 'unlisted', label: 'Unlisted' }, { value: 'archived', label: 'Archived' }]} />
        </div>
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="displayOrder">Display order</FieldLabel>
          <TextInput
            id="displayOrder"
            name="displayOrder"
            type="number"
            min={0}
            defaultValue={product.displayOrder}
            className="w-28"
          />
        </div>
      </div>

      <Button type="submit" disabled={pending} className="w-fit">
        {pending ? 'Saving…' : 'Save item'}
      </Button>

      <ErrorText role="alert">{state.error}</ErrorText>
    </form>
  );
}
