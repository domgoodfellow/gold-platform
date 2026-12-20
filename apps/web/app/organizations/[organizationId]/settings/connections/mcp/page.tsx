import { redirect } from 'next/navigation';

/** MCP servers is its own Settings destination now; links to its old address under Connections still arrive. */
export default async function McpServersMoved({ params }: PageProps<'/organizations/[organizationId]/settings/connections/mcp'>) {
  const { organizationId } = await params;
  redirect(`/organizations/${organizationId}/settings/mcp`);
}
