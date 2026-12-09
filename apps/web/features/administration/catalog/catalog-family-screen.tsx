import { platformAncestry, platformHref } from '@/lib/navigation/administration';
import { RecordHeader } from '@/components/headers/record-header';
import { SectionHeading } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { Badge } from '@/components/display/data';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import type { CatalogFeature } from '@/lib/domain/catalogue/catalogue';
import type { CatalogFamilyModel } from '@/lib/application/administration/catalog-family';
import { FeatureStatusBadges } from '@/features/catalogue/feature-badges';
import { EditModuleSheet, EditProductSheet, FeatureSheet } from '@/features/administration/catalog/family-forms';
import { Button } from '@/components/controls/button';
import { Widget, WidgetGrid } from '@/components/display/widget';
import { AppPage } from '@/components/layout/app-page';

export function CatalogFamilyScreen({ goldId, model, mayOpenPlans }: { goldId: string; model: CatalogFamilyModel; mayOpenPlans: boolean }) {
  const { product, modules, featuresByModule, featureById, dependenciesByFeature, mappingsByFeature,
    grantingPlansByFeature, plansIncludingProduct, totalFeatures, byState, meteredCount, providerCapabilities } = model;

  // Every dependency edge touching a Feature in this Product.
  // requiredBy is the inverse edge — cheap to derive without a second query per feature.

  // Which Plans currently grant which Feature — computed once per Plan, not once per Feature.

  return (
    <AppPage>
      <RecordHeader
        title={product.label}
        crumbs={[...platformAncestry(goldId, 'products'), { label: 'Products', href: platformHref(goldId, 'developer/products') }, { label: product.label }]}
        summary={<span className="inline-flex flex-wrap gap-1.5"><Badge tone={product.lifecycle === 'stable' ? 'success' : 'neutral'}>{product.lifecycle}</Badge><Badge>{product.saleStatus}</Badge></span>}
        actions={<EditProductSheet product={product} />}
      />

      <WidgetGrid>
        <Widget title="Feature groups" value={modules.length} />
        <Widget title="Features" value={totalFeatures} />
        <Widget title="Metered Features" value={meteredCount} />
        <Widget title="Plans including this" value={plansIncludingProduct.length} />
      </WidgetGrid>

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="modules">Features</TabsTrigger>
          <TabsTrigger value="plans">Plan coverage</TabsTrigger>
          <TabsTrigger value="requirements">Requirements</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          <Card as="section">
            <SectionHeading>What is built</SectionHeading>
            <p className="mt-1 text-sm text-muted-foreground">
              {byState.available} available, {byState.partial} partial, {byState.planned} planned — out of {totalFeatures}{' '}
              catalogued Features.
            </p>
          </Card>
        </TabsContent>

        <TabsContent value="modules" className="mt-4">
          <Card className="py-0">
          <Accordion type="multiple" defaultValue={modules.map((m) => m.id)}>
            {modules.map((module) => {
              const features = featuresByModule.get(module.id) ?? [];
              const counts = {
                available: features.filter((f) => f.implementationState === 'available').length,
                partial: features.filter((f) => f.implementationState === 'partial').length,
                planned: features.filter((f) => f.implementationState === 'planned').length,
              };
              return (
                <AccordionItem key={module.id} value={module.id}>
                  <AccordionTrigger>
                    <div>
                      <div className="font-medium">{module.label}</div>
                      <div className="text-xs font-normal text-muted-foreground">
                        {module.description} · {counts.available} available, {counts.partial} partial, {counts.planned} planned
                      </div>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="mb-3">
                      <EditModuleSheet module={module} familyKey={product.key} />
                    </div>
                    <ul className="flex flex-col divide-y divide-border">
                      {features.map((feature) => {
                        const deps = dependenciesByFeature.get(feature.id);
                        return (
                          <li key={feature.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                            <div className="min-w-0">
                              <p className="text-sm font-medium">{feature.label}</p>
                              {feature.description ? (
                                <p className="truncate text-xs text-muted-foreground">{feature.description}</p>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-3">
                              <FeatureStatusBadges feature={feature} />
                              <FeatureSheet
                                feature={feature}
                                familyKey={product.key}
                                dependsOn={(deps?.requires ?? []).map((id) => featureById.get(id)).filter((f): f is CatalogFeature => !!f)}
                                requiredBy={(deps?.requiredBy ?? []).map((id) => featureById.get(id)).filter((f): f is CatalogFeature => !!f)}
                                runtimeMappings={mappingsByFeature.get(feature.id) ?? []}
                                grantingPlans={grantingPlansByFeature.get(feature.id) ?? []}
                                trigger={
                                  <Button type="button" tone="secondary" size="small">
                                    Inspect
                                  </Button>
                                }
                              />
                            </div>
                          </li>
                        );
                      })}
                      {features.length === 0 ? <li className="py-2 text-sm text-muted-foreground">No Features yet.</li> : null}
                    </ul>
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
          </Card>
        </TabsContent>

        <TabsContent value="plans" className="mt-4">
          <Card>
          {plansIncludingProduct.length === 0 ? (
            <p className="text-sm text-muted-foreground">No Plan currently includes this Product.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {plansIncludingProduct.map((plan) => (
                <li key={plan.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>{plan.label}</span>
                  {mayOpenPlans && plan.priceBookItemId ? (
                    <a href={`/organizations/${goldId}/finance/catalog/${plan.priceBookItemId}`} className="underline underline-offset-4">
                      Open plan
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          </Card>
        </TabsContent>

        <TabsContent value="requirements" className="mt-4">
          <Card as="section">
          <SectionHeading>Services required</SectionHeading>
          {providerCapabilities.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No feature in this product requires an external service.</p>
          ) : (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {providerCapabilities.map((capability) => (
                <Badge key={capability}>{capability}</Badge>
              ))}
            </ul>
          )}
          </Card>
        </TabsContent>
      </Tabs>
    </AppPage>
  );
}
