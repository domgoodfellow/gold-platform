import Link from "next/link";
import { requireOrganization } from "@/lib/route/organization";
import { readSupport, type RecordKind } from "@/lib/domain/support/support";
import { NewCase } from "./editors";
import { Badge } from "./ui";
import { CompactEmptyState, OperationalPanel } from "@/components/operational/primitives";

export async function RelatedSupport({
  organizationId,
  kind,
  recordId,
  customerId,
  customerName,
}: {
  organizationId: string;
  kind: RecordKind;
  recordId: string;
  customerId?: string | null;
  customerName?: string;
}) {
  const { db, organization } = await requireOrganization(organizationId);
  if (!organization.capabilities.includes("support.read")) return null;
  const filters: Record<string, string> =
    kind === "customer" ? { customer: recordId } : { related: recordId };
  const data = await readSupport(db, organizationId, "cases", filters);
  const base = `/organizations/${organizationId}/support/cases`;
  const defaults = {
    [kind]: recordId,
    ...(customerId ? { customer: customerId, customerName } : {}),
    ...(kind === "customer" ? { customerName } : {}),
  };
  const mayCreate = organization.capabilities.includes("support.case.create");
  return (
    <OperationalPanel
      body="edge-to-edge"
      density="compact"
      title="Support Cases"
      count={data.total}
      href={data.total ? `${base}?${new URLSearchParams(filters)}` : undefined}
      action={mayCreate ? (
        <NewCase
          organizationId={organizationId}
          data={data}
          defaults={defaults}
          mayAssign={organization.capabilities.includes("support.case.assign")}
          label="Create Support Case"
          primary={false}
        />
      ) : undefined}
    >
      {data.cases.length ? (
        <div className="divide-y divide-border">
          {data.cases.slice(0, 5).map((c) => (
            <Link
              key={c.id}
              href={`${base}/${c.id}`}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm hover:bg-hover"
            >
              <span className="min-w-0 truncate font-medium">
                {c.case_number} · {c.title}
              </span>
              <Badge value={c.status} />
            </Link>
          ))}
        </div>
      ) : (
        <CompactEmptyState>No linked Support Cases.</CompactEmptyState>
      )}
    </OperationalPanel>
  );
}
