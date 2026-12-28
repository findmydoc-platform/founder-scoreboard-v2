"use client";

import { useState } from "react";
import { WorkspaceContentSkeleton } from "@/features/planning/templates/workspace-loading-shell";
import { AdministrationOverview } from "@/features/administration/organisms/administration-overview";
import { IntegrationsDeliveryAdministration } from "@/features/administration/organisms/integrations-delivery-administration";
import { PlanningPromptTemplatesAdministration } from "./planning-prompt-templates-administration";
import { PeopleAccessAdministration } from "@/features/administration/organisms/people-access-administration";
import { AdministrationWorkspaceTemplate, type AdministrationTab } from "@/features/administration/templates/administration-workspace-template";
import { useAdministrationWorkspaceController } from "@/features/administration/hooks/use-administration-workspace-controller";
import type { AuthorityCapabilities } from "@/features/administrator-access/model/administrator-access";
import type { BrowserApiClient } from "@/lib/browser-api-client";
import { UiButton, UiEmptyState, UiNotice } from "@/shared/atoms/ui-primitives";

export function AdministrationWorkspaceHost({ apiClient, planningState, capabilities, onAdministratorAccessInvalid }: {
  apiClient: BrowserApiClient;
  planningState: import("@/features/planning/model/planning-state").PlanningState;
  capabilities: AuthorityCapabilities;
  onAdministratorAccessInvalid: () => void;
}) {
  const controller = useAdministrationWorkspaceController({
    planningState,
    capabilities,
    onAdministratorAccessInvalid,
  });
  const technical = Boolean(controller.model && controller.coverage.technical && capabilities.technicalAdministration);
  const [activeTab, setActiveTab] = useState<AdministrationTab>(capabilities.technicalAdministration ? "overview" : "people");
  const visibleTab = technical ? activeTab : "people";
  const visibleTabs: AdministrationTab[] = technical ? ["overview", "people", "integrations", "prompt-templates"] : ["people"];
  const { model } = controller;

  if (!capabilities.manageAdministratorEligibility) {
    return <UiEmptyState tone="warning" minHeight="md">Für Administration ist eine CEO-Sitzung oder ein aktiver Adminzugang erforderlich.</UiEmptyState>;
  }
  if (controller.readStatus === "forbidden") return <UiEmptyState tone="warning" minHeight="md">Der Administrationszugang ist nicht mehr gültig.</UiEmptyState>;
  const failure = controller.readStatus === "unavailable" && (
    <UiNotice tone="warning" role="alert">
      <p>Administrationsdaten konnten nicht geladen werden.</p>
      <UiButton className="mt-2 min-h-11" onClick={() => void controller.load()}>Erneut laden</UiButton>
    </UiNotice>
  );
  if (!model) {
    return failure || (
      <div role="status" aria-label="Administration wird geladen">
        <WorkspaceContentSkeleton variant="administration" />
      </div>
    );
  }

  return (
    <AdministrationWorkspaceTemplate activeTab={visibleTab} visibleTabs={visibleTabs} onTabChange={setActiveTab}>
      {failure}
      {visibleTab === "overview" && technical && <AdministrationOverview model={model} onNavigate={setActiveTab} onRefresh={() => void controller.load()} />}
      {visibleTab === "people" && (
        <PeopleAccessAdministration
          busy={false}
          model={model}
          showTechnicalIdentity={technical}
          planningState={planningState}
        />
      )}
      {technical && (
        <div hidden={visibleTab !== "prompt-templates"}>
          <PlanningPromptTemplatesAdministration
            active={visibleTab === "prompt-templates"}
            apiClient={apiClient}
            onAdministratorAccessInvalid={onAdministratorAccessInvalid}
          />
        </div>
      )}
      {visibleTab === "integrations" && technical && (
        <IntegrationsDeliveryAdministration
          busy={false}
          model={model}
          planningState={planningState}
        />
      )}
    </AdministrationWorkspaceTemplate>
  );
}
