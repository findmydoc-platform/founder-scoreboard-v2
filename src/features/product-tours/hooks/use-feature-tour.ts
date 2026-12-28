"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { PlanningState } from "@/features/planning/model/planning-state";
import type { PlanningShellState, Profile } from "@/lib/types";
import type { AppWorkspace } from "@/features/planning/model/workspace-routes";
import { featureTours } from "@/features/product-tours/model/feature-tour-registry";
import {
  shouldReleaseFeatureTourClaim,
  type FeatureTourRunClaim,
} from "@/features/product-tours/model/feature-tour-run-state";
import { productUpdates } from "@/features/product-updates/model/product-update-registry";
import { selectAvailableFeatureTours, selectNextFeatureTour } from "@/features/product-tours/model/feature-tour-selection";

export type FeatureTourProviderProps = {
  planningState: Pick<PlanningState, "acknowledgeFeatureTour">;
  currentProfile: Profile | null;
  data: PlanningShellState;
  setWorkspace: (workspace: AppWorkspace) => void;
  workspace: AppWorkspace;
};

type TourStatus = {
  kind: "error" | "loading";
  message: string;
} | null;

type FeatureTourResume = {
  profileId: string | null;
  workspace: AppWorkspace;
  stepIndex: number;
  tourId: string;
};

const featureTourResumeStorageKey = "founderops.feature-tour.resume-v1";

function readFeatureTourResume(workspace: AppWorkspace, profileId: string | null): FeatureTourResume | null {
  try {
    const raw = window.sessionStorage.getItem(featureTourResumeStorageKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<FeatureTourResume>;
    if (typeof value.tourId !== "string" || !Number.isInteger(value.stepIndex) || value.stepIndex! < 0) return null;
    if (value.profileId !== profileId || value.workspace !== workspace) return null;
    return { tourId: value.tourId, stepIndex: value.stepIndex!, profileId, workspace };
  } catch {
    return null;
  }
}

function clearFeatureTourResume() {
  try {
    window.sessionStorage.removeItem(featureTourResumeStorageKey);
  } catch {
    // A blocked session storage must not prevent a regular one-page tour.
  }
}

function persistFeatureTourResume(resume: FeatureTourResume) {
  try {
    window.sessionStorage.setItem(featureTourResumeStorageKey, JSON.stringify(resume));
    return true;
  } catch {
    return false;
  }
}

function findVisibleTourElement(selector: string) {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).find((element) => {
    const style = window.getComputedStyle(element);
    return element.getClientRects().length > 0 && style.visibility !== "hidden";
  }) || null;
}

function waitForElement(selector: string, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve(null);
  window.dispatchEvent(new CustomEvent("fmd:reveal-header-action", { detail: { selector } }));
  const existing = findVisibleTourElement(selector);
  if (existing) return Promise.resolve(existing);

  return new Promise<Element | null>((resolve) => {
    const cancel = () => finish(null);
    const timeout = window.setTimeout(cancel, 8000);
    function finish(target: Element | null) {
      signal.removeEventListener("abort", cancel);
      window.clearTimeout(timeout);
      observer.disconnect();
      resolve(target);
    }
    const observer = new MutationObserver(() => {
      const element = findVisibleTourElement(selector);
      if (element) finish(element);
    });
    signal.addEventListener("abort", cancel, { once: true });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  });
}

export function useFeatureTour({
  planningState,
  currentProfile,
  data,
  setWorkspace,
  workspace,
}: FeatureTourProviderProps) {
  const [requestedTourId, setRequestedTourId] = useState<string | null>(null);
  const tour = featureTours.find(definition => definition.id === requestedTourId);
  const [tourRequested, setTourRequested] = useState(false);
  const [resumeStepIndex, setResumeStepIndex] = useState(0);
  const [tourStatus, setTourStatus] = useState<TourStatus>(null);
  const startedTourRef = useRef("");
  const resumeTimer = useRef<number | undefined>(undefined);
  const profileId = currentProfile?.id ?? null;
  const navigate = useEffectEvent(setWorkspace);
  useEffect(() => {
    const resume = readFeatureTourResume(workspace, profileId);
    const resumedTour = resume && selectAvailableFeatureTours(featureTours, productUpdates).find((definition) => definition.id === resume.tourId);
    if (!resume || !resumedTour?.steps[resume.stepIndex]) {
      clearFeatureTourResume();
      return;
    }
    resumeTimer.current = window.setTimeout(() => {
      clearFeatureTourResume();
      setResumeStepIndex(resume.stepIndex);
      setRequestedTourId(resume.tourId);
      setTourStatus({ kind: "loading", message: "Hilfe-Tour wird fortgesetzt …" });
      setTourRequested(true);
    }, 0);
    return () => window.clearTimeout(resumeTimer.current);
  }, [workspace, profileId]);

  useEffect(() => {
    const startFeatureTour = (event: Event) => {
      event.preventDefault();
      window.clearTimeout(resumeTimer.current);
      const detail = event instanceof CustomEvent ? event.detail as { tourId?: unknown } | undefined : undefined;
      const explicitTourId = typeof detail?.tourId === "string" ? detail.tourId : "";
      const availableTours = selectAvailableFeatureTours(featureTours, productUpdates);
      const selectedTour = explicitTourId
        ? availableTours.find((definition) => definition.id === explicitTourId)
        : currentProfile
          ? selectNextFeatureTour(availableTours, workspace, currentProfile.id, data.profileFeatureTourAcknowledgements)
          : undefined;
      if (!selectedTour) {
        clearFeatureTourResume();
        setTourRequested(false);
        setTourStatus({
          kind: "error",
          message: explicitTourId ? "Diese Hilfe-Tour ist nicht verfügbar." : "Keine neue Hilfe-Tour verfügbar.",
        });
        return;
      }
      if (startedTourRef.current === selectedTour.id) return;
      clearFeatureTourResume();
      setResumeStepIndex(0);
      setRequestedTourId(selectedTour.id);
      setTourStatus({ kind: "loading", message: "Hilfe-Tour wird vorbereitet …" });
      setTourRequested(true);
    };
    window.addEventListener("fmd:start-feature-tour", startFeatureTour);
    return () => window.removeEventListener("fmd:start-feature-tour", startFeatureTour);
  }, [currentProfile, data.profileFeatureTourAcknowledgements, workspace]);

  useEffect(() => {
    if (tourStatus?.kind !== "error") return;
    const timeout = window.setTimeout(() => setTourStatus(null), 8000);
    return () => window.clearTimeout(timeout);
  }, [tourStatus]);

  useEffect(() => {
    if (!tourRequested || !tour || startedTourRef.current === tour.id) return;
    const activeTour = tour;
    const controller = new AbortController();
    const { signal } = controller;
    let activeDriver: import("driver.js").Driver | undefined;
    let seenMarked = false;
    const run: FeatureTourRunClaim = {
      driverStarted: false,
      tourId: activeTour.id,
    };
    startedTourRef.current = activeTour.id;

    const runIsActive = () => !signal.aborted;

    const failTour = (message: string) => {
      if (!runIsActive()) return;
      if (startedTourRef.current === activeTour.id) startedTourRef.current = "";
      setRequestedTourId(null);
      setTourRequested(false);
      setTourStatus({ kind: "error", message });
    };

    const markSeen = async () => {
      if (seenMarked || !runIsActive() || !profileId) return;
      seenMarked = true;
      await planningState.acknowledgeFeatureTour(profileId, activeTour.id);
    };

    async function startTour() {
      const startingStepIndex = resumeStepIndex;
      const tourSteps = activeTour.steps.slice(startingStepIndex);
      if (!tourSteps.length) {
        failTour("Hilfe-Tour konnte nicht vorbereitet werden. Bitte versuche es erneut.");
        return;
      }

      if (
        startingStepIndex === 0
        && activeTour.startWorkspace
        && activeTour.startWorkspace !== workspace
      ) {
        const resumeStored = persistFeatureTourResume({
          profileId,
          workspace: activeTour.startWorkspace,
          tourId: activeTour.id,
          stepIndex: 0,
        });
        if (!resumeStored) {
          failTour("Hilfe-Tour konnte nicht fortgesetzt werden. Bitte versuche es erneut.");
          return;
        }
        navigate(activeTour.startWorkspace);
        return;
      }

      const initialStep = tourSteps[0]?.fallback ?? tourSteps[0];
      const initialSelector = startingStepIndex === 0
        ? activeTour.requiredSelectors[0]
        : typeof initialStep?.element === "string" ? initialStep.element : "";
      const trigger = initialSelector ? await waitForElement(initialSelector, signal) : null;
      if (!runIsActive()) return;
      if (!trigger) {
        failTour("Hilfe-Tour konnte nicht vorbereitet werden. Bitte versuche es erneut.");
        return;
      }

      if (startingStepIndex === 0 && activeTour.openAccountMenu) {
        window.dispatchEvent(new CustomEvent("fmd:open-account-menu"));
        const menuItem = await waitForElement(activeTour.requiredSelectors[1], signal);
        if (!runIsActive()) return;
        if (!menuItem) {
          failTour("Hilfe-Tour konnte nicht vorbereitet werden. Bitte versuche es erneut.");
          return;
        }
      }

      const { driver } = await import("driver.js");
      if (!runIsActive()) return;
      let stepTransitionPending = false;
      let tourFinished = false;
      const finishTour = () => {
        if (tourFinished) return;
        tourFinished = true;
        activeDriver = undefined;
        if (!runIsActive()) return;
        window.dispatchEvent(new CustomEvent("fmd:close-header-actions"));
        if (startedTourRef.current === activeTour.id) startedTourRef.current = "";
        setTourRequested(false);
        setRequestedTourId(null);
        setResumeStepIndex(0);
      };
      const driverObject = driver({
        allowClose: true,
        doneBtnText: "Fertig",
        nextBtnText: "Weiter",
        prevBtnText: "Zurück",
        showButtons: ["next", "close"],
        showProgress: true,
        stagePadding: 6,
        stageRadius: 8,
        onDestroyStarted: (_element, _step, options) => {
          options.driver.destroy();
          finishTour();
        },
        onDestroyed: finishTour,
        steps: tourSteps.map((definition, index) => {
          const step = definition.fallback && typeof definition.element === "string" && !findVisibleTourElement(definition.element)
            ? definition.fallback
            : definition;
          const stepIndex = startingStepIndex + index;
          return ({
          ...step,
          element: typeof step.element === "string" ? findVisibleTourElement(step.element) ?? step.element : step.element,
          popover: {
            progressText: activeTour.stepTransitions ? `${stepIndex + 1} von ${activeTour.steps.length}` : "{{current}} von {{total}}",
            ...step.popover,
            onPopoverRender: () => {
              if (stepIndex === 0) markSeen().catch(() => undefined);
            },
            onDoneClick: (_element, _step, opts) => {
              opts.driver.destroy();
              finishTour();
              if (activeTour.doneWorkspace) {
                navigate(activeTour.doneWorkspace);
              }
            },
            onPrevClick: (_element, _step, opts) => {
              if (stepTransitionPending) return;
              stepTransitionPending = true;
              void (async () => {
                const previousStep = opts.driver.getConfig().steps?.[index - 1];
                const selector = typeof previousStep?.element === "string" ? previousStep.element : "";
                const target = selector ? await waitForElement(selector, signal) : true;
                if (!runIsActive() || tourFinished || !opts.driver.isActive()) return;
                if (!target) {
                  opts.driver.destroy();
                  failTour("Hilfe-Tour konnte nicht vorbereitet werden. Bitte versuche es erneut.");
                  return;
                }
                opts.driver.movePrevious();
              })().finally(() => {
                stepTransitionPending = false;
              });
            },
            onNextClick: (_element, _step, opts) => {
              const transition = activeTour.stepTransitions?.[stepIndex];
              if (stepTransitionPending) return;
              stepTransitionPending = true;
              void (async () => {
                const nextStepIndex = stepIndex + 1;
                const movesWorkspace = Boolean(transition?.workspace && transition.workspace !== workspace);
                if (movesWorkspace) {
                  const resumeStored = persistFeatureTourResume({
                    profileId,
                    workspace: transition!.workspace!,
                    tourId: activeTour.id,
                    stepIndex: nextStepIndex,
                  });
                  if (!resumeStored) {
                    opts.driver.destroy();
                    failTour("Hilfe-Tour konnte nicht fortgesetzt werden. Bitte versuche es erneut.");
                    return;
                  }
                  opts.driver.destroy();
                  navigate(transition!.workspace!);
                  return;
                }
                const nextStep = opts.driver.getConfig().steps?.[index + 1];
                const nextSelector = typeof nextStep?.element === "string" ? nextStep.element : "";
                const target = nextSelector ? await waitForElement(nextSelector, signal) : true;
                if (!runIsActive() || tourFinished || !opts.driver.isActive()) return;
                if (!target) {
                  opts.driver.destroy();
                  failTour("Hilfe-Tour konnte nicht vorbereitet werden. Bitte versuche es erneut.");
                  return;
                }
                opts.driver.moveNext();
              })().finally(() => {
                stepTransitionPending = false;
              });
            },
          },
          });
        }),
      });

      run.driverStarted = true;
      activeDriver = driverObject;
      driverObject.drive();
      setTourStatus(null);
    }

    startTour().catch(() => {
      failTour("Hilfe-Tour konnte nicht geladen werden. Bitte versuche es erneut.");
    });

    return () => {
      controller.abort();
      if (activeDriver) {
        startedTourRef.current = "";
        activeDriver.destroy();
      } else if (shouldReleaseFeatureTourClaim(run, startedTourRef.current)) {
        startedTourRef.current = "";
      }
    };
  }, [planningState, profileId, resumeStepIndex, tour, tourRequested, workspace]);

  return tourStatus;
}
