import type { DriveStep } from "driver.js";
import type { AppWorkspace } from "@/features/planning/model/workspace-routes";

export type FeatureTourStepTransition = {
  workspace?: AppWorkspace;
};

export type FeatureTourDefinition = {
  doneWorkspace?: AppWorkspace;
  id: string;
  openAccountMenu?: boolean;
  productUpdateId?: string;
  requiredSelectors: readonly string[];
  startWorkspace?: AppWorkspace;
  /** Transition after the step at the matching index, before the next step is shown. */
  stepTransitions?: readonly (FeatureTourStepTransition | undefined)[];
  steps: readonly (DriveStep & { fallback?: DriveStep })[];
  workspaceScope?: AppWorkspace;
};

const workspaceCleanupTourId = "workspace-cleanup-v2";
const profileSettingsTourId = "profile-settings-v1";
const planningMyTasksScopeTourId = "planning-my-tasks-scope-v1";
const backlogTourId = "backlog-prioritization-v1";
const backlogLevel = "[data-tour-id='backlog-level-switch'][aria-busy='false']";
const openColumn = "[data-tour-id='board-header-Offen']";

export const featureTours: readonly FeatureTourDefinition[] = [
  {
    id: "kanban-placement-v1",
    productUpdateId: "2026-12-24-kanban",
    startWorkspace: "backlog",
    requiredSelectors: [backlogLevel],
    stepTransitions: [{ workspace: "planning" }],
    steps: [
      {
        element: "[data-tour-id='backlog-to-board']:enabled",
        disableActiveInteraction: true,
        popover: {
          title: "Aufs Board",
          description: "Mit „Aufs Board“ planst du dieses Deliverable ein. Die Tour wechselt jetzt zum Kanban und lässt die Aufgabe im Backlog.",
          nextBtnText: "Zum Kanban",
        },
        fallback: {
          element: backlogLevel,
          disableActiveInteraction: true,
          popover: {
            title: "Aufs Board",
            description: "Wähle „Deliverables“. Sobald du für eine Aufgabe zuständig bist, kannst du sie mit „Aufs Board“ einplanen. Prüfe bei leerer Liste auch deine Filter.",
            nextBtnText: "Zum Kanban",
          },
        },
      },
      {
        element: "[data-tour-id='board-to-backlog'][aria-disabled='false']",
        disableActiveInteraction: true,
        popover: {
          title: "Ins Backlog",
          description: "Damit stellst du die Karte zurück. Ihr Status bleibt erhalten. Wenn du sie wieder aufs Board holst, erscheint sie in derselben Spalte.",
        },
        fallback: {
          element: openColumn,
          disableActiveInteraction: true,
          popover: {
            title: "Ins Backlog",
            description: "Auf deinen offenen Karten findest du neben dem Status „Ins Backlog“. Damit stellst du die Karte zurück und behältst den bisherigen Status.",
          },
        },
      },
      {
        element: "[data-tour-id='board-header-Erledigt']",
        disableActiveInteraction: true,
        popover: {
          title: "Mit Nachweis abschließen",
          description: "Öffne dein Deliverable. Ergänze einen Nachweis-Link oder verknüpfe einen Pull Request. Ein Nachweis am direkten Sub-Issue genügt auch. Wähle dann auf der Karte „Erledigt“.",
          doneBtnText: "Fertig",
        },
      },
    ],
  },
  {
    id: backlogTourId,
    workspaceScope: "backlog",
    requiredSelectors: ["[data-tour-id='backlog-overview']"],
    steps: [
      {
        element: "[data-tour-id='backlog-overview']",
        popover: {
          title: "Backlog priorisieren",
          description: "Die Priorität beschreibt die Dringlichkeit. Der Rang bestimmt die Reihenfolge im Backlog.",
          side: "bottom",
          align: "start",
        },
      },
      {
        element: backlogLevel,
        popover: {
          title: "Aufgaben auswählen",
          description: "Wechsle zwischen Epics, Initiativen und Deliverables. Deine Filter gelten für die gewählte Ebene.",
          side: "bottom",
          align: "start",
        },
      },
      {
        element: "[data-tour-id='backlog-deliverable-ranking']",
        popover: {
          title: "Deliverables sortieren",
          description: "Öffne die Rangfolge. Als CEO oder Deputy kannst du Deliverables über das Aktionsmenü oder den Griff verschieben.",
          side: "top",
          align: "start",
        },
        fallback: {
          element: backlogLevel,
          popover: {
            title: "Deliverables sortieren",
            description: "Wähle die Ebene Deliverables. Unter der Liste findest du die Rangfolge.",
          },
        },
      },
    ],
  },
  {
    id: workspaceCleanupTourId,
    openAccountMenu: true,
    doneWorkspace: "profile",
    requiredSelectors: ["[data-tour-id='account-menu-trigger']", "[data-tour-id='profile-menu-link']"],
    steps: [
      {
        element: "[data-tour-id='workspace-nav-planning']",
        fallback: {
          element: "[data-tour-id='account-menu-trigger']",
          popover: {
            title: "Kanban und Backlog",
            description: "Im Navigationsmenü wechselst du zwischen Kanban und Backlog. Deine Einstellungen findest du im Account-Menü.",
          },
        },
        popover: {
          title: "Kanban und Backlog",
          description: "Über Kanban und Backlog wechselst du zwischen eingeplanter Arbeit und Aufgaben für später.",
          side: "right",
          align: "center",
        },
      },
      {
        element: "[data-tour-id='profile-menu-link']",
        popover: {
          title: "Profil-Einstellungen sind schlanker",
          description: "Hier änderst du dein Profil, deine Benachrichtigungen und die Voreinstellungen für die Planung.",
          side: "left",
          align: "start",
          doneBtnText: "Profil öffnen",
        },
      },
    ],
  },
  {
    id: planningMyTasksScopeTourId,
    workspaceScope: "planning",
    requiredSelectors: ["[data-tour-id='planning-task-scope']"],
    steps: [
      {
        element: "[data-tour-id='planning-task-scope']",
        popover: {
          title: "Meine Aufgaben",
          description: "„Meine“ zeigt deine Deliverables und die Karten, auf denen du noch offene Sub-Issues hast.",
          side: "bottom",
          align: "start",
        },
      },
    ],
  },
  {
    id: profileSettingsTourId,
    openAccountMenu: true,
    doneWorkspace: "profile",
    requiredSelectors: ["[data-tour-id='account-menu-trigger']", "[data-tour-id='profile-menu-link']"],
    steps: [
      {
        element: "[data-tour-id='account-menu-trigger']",
        popover: {
          title: "Profil-Einstellungen",
          description: "Deine persönlichen Einstellungen liegen jetzt im Account-Menü.",
          side: "bottom",
          align: "end",
        },
      },
      {
        element: "[data-tour-id='profile-menu-link']",
        popover: {
          title: "Mein Profil",
          description: "Hier öffnest du dein Profil, die Benachrichtigungen und deine Voreinstellungen für die Planung.",
          side: "left",
          align: "start",
          doneBtnText: "Profil öffnen",
        },
      },
    ],
  },
] as const satisfies readonly FeatureTourDefinition[];
