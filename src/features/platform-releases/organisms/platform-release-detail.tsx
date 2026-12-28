"use client";

import { SiGithub } from "@icons-pack/react-simple-icons";
import { CheckCircle2, ChevronDown, ChevronRight, Code2, Download, ExternalLink, Maximize2, MinusCircle, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePlanningBusinessState } from "@/features/planning/hooks/use-planning-business-state";
import { useModalDialog } from "@/shared/hooks/use-modal-dialog";
import { platformReleaseReferenceUrl } from "../model/platform-release-manifest";
import { formatReleaseDate, highlightedChanges, releaseKindLabel, releaseTitle, type PlatformReleaseContent, type PlatformReleasePlanningLink, type PlatformReleasePlanningReference, type PlatformReleaseRecord, type PlatformReleaseReferenceState } from "../model/platform-release-model";
import { taskDetailHrefWithReturnTo } from "@/features/tasks/model/task-detail-return-navigation";

type Props = {
  release: PlatformReleaseContent | PlatformReleaseRecord;
  referenceState?: PlatformReleaseReferenceState;
  onRetryReferences?: () => void;
  onReloadRelease?: () => void;
  technicalInitiallyOpen?: boolean;
};

function ExternalAnchor({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  return <a href={href} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-blue-700 hover:text-blue-900 hover:underline ${className}`}>{children}<ExternalLink size={13} aria-hidden="true" /></a>;
}

function PlanningLinks({ version, state, onRetry, onReload }: {
  version: string; state: PlatformReleaseReferenceState; onRetry?: () => void; onReload?: () => void;
}) {
  const statusHeading = useRef<HTMLHeadingElement>(null);
  const returnTo = `/team/platform-releases/${encodeURIComponent(version)}`;
  const references = state.status === "ready" ? state.planningReferences : [];
  const retry = (read: () => void) => {
    statusHeading.current?.focus();
    read();
  };
  const links = [...new Map(references.flatMap((reference) => reference.taskLinks).map((link) => [link.id, link])).values()];
  const initiatives = links.filter((link) => link.type === "initiative");
  const deliverables = links.filter((link) => link.type === "deliverable");
  const subIssues = links.filter((link) => link.type === "sub_issue");
  const group = (label: string, items: PlatformReleasePlanningLink[]) => items.length ? (
    <div>
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1.5 space-y-1.5">
        {items.map((link) => <Link key={link.id} href={taskDetailHrefWithReturnTo(link.href, returnTo)} className="flex min-w-0 items-start gap-1.5 text-blue-700 hover:underline"><span className="min-w-0 flex-1"><span className="line-clamp-2 block text-sm font-semibold leading-5">{link.title}</span><span className="block truncate text-xs font-medium">#{link.issueNumber || link.id}</span></span><ExternalLink size={12} className="mt-1 shrink-0" aria-hidden="true" /></Link>)}
      </div>
    </div>
  ) : null;
  return (
    <div className="space-y-5 border-t border-slate-200 pt-5">
      <h2 ref={statusHeading} tabIndex={-1} className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">Verknüpfte Planung</h2>
      {state.status === "not-loaded" || state.status === "loading" ? <p role="status" className="text-sm leading-6 text-slate-500">Planungszuordnungen werden geprüft.</p> : null}
      {state.status === "unavailable" ? <div role="status" className="text-sm leading-6 text-slate-600">
        <p>Planungszuordnungen konnten nicht geladen werden.</p>
        {onRetry ? <button type="button" onClick={() => retry(onRetry)} className="min-h-11 text-left font-semibold text-blue-700 hover:underline">Planungszuordnungen erneut laden</button> : null}
      </div> : null}
      {state.status === "forbidden" ? <p role="status" className="text-sm leading-6 text-slate-600">Kein Zugriff auf die Planungszuordnungen.</p> : null}
      {state.status === "stale-manifest" ? <div role="status" className="text-sm leading-6 text-slate-600">
        <p>Die Release-Daten haben sich geändert.</p>
        {onReload ? <button type="button" onClick={() => retry(onReload)} className="min-h-11 text-left font-semibold text-blue-700 hover:underline">Release neu laden</button> : null}
      </div> : null}
      {group("Initiative", initiatives)}
      {group("Deliverable", deliverables)}
      {subIssues.length ? (
        <details>
          <summary className="cursor-pointer list-none text-sm font-semibold text-blue-700">{subIssues.length} verknüpfte Sub-Issues anzeigen <ChevronDown size={15} className="inline" /></summary>
          <div className="mt-2 space-y-1.5">{subIssues.map((link) => <Link key={link.id} href={taskDetailHrefWithReturnTo(link.href, returnTo)} className="block text-xs font-medium leading-5 text-blue-700 hover:underline">#{link.issueNumber || link.id} {link.title}</Link>)}</div>
        </details>
      ) : null}
      {state.status === "ready" && !links.length ? <p className="text-sm leading-6 text-slate-500">Noch keine Planungszuordnung erkannt.</p> : null}
      {state.status === "ready" ? <p className="text-xs leading-5 text-slate-500">Über Pull Requests und Issues automatisch zugeordnet</p> : null}
    </div>
  );
}

function ReleaseImage({ src, alt }: { src: string; alt: string }) {
  const [open, setOpen] = useState(false);
  const previewRef = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);
  const dialogRef = useModalDialog<HTMLDivElement>({ open, onClose: close, restoreFocusRef: previewRef });

  return (
    <>
      <button
        ref={previewRef}
        type="button"
        aria-haspopup="dialog"
        aria-label={`Bild vergrößern: ${alt}`}
        onClick={() => setOpen(true)}
        className="group grid aspect-video w-full min-w-0 cursor-zoom-in grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)] items-end gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-2 shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} className="size-full object-contain" referrerPolicy="no-referrer" />
        <span aria-hidden="true" className="grid size-8 place-items-center rounded-md border border-slate-200 bg-white text-slate-700 shadow-sm group-hover:text-blue-700">
          <Maximize2 size={16} />
        </span>
      </button>
      {open && createPortal(
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={alt}
          tabIndex={-1}
          onClick={(event) => {
            if (event.target === event.currentTarget) close();
          }}
          className="fixed inset-0 grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] place-items-center gap-3 bg-slate-950 p-3 sm:p-6 [html:has(&)]:bg-slate-950"
        >
          <button
            type="button"
            onClick={close}
            aria-label="Bildansicht schließen"
            className="grid size-11 place-items-center justify-self-end rounded-full bg-white text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <X size={20} aria-hidden="true" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={alt} className="max-h-full max-w-full object-contain" referrerPolicy="no-referrer" />
        </div>,
        document.body,
      )}
    </>
  );
}

function ChangeEntry({ release, change }: { release: PlatformReleaseContent; change: PlatformReleaseContent["manifest"]["changes"][number] }) {
  const visual = change.visualUrls[0];
  const visualMeta = release.manifest.visuals.find((item) => item.url === visual);
  return (
    <article className={`grid gap-5 border-t border-slate-200 py-7 first:border-t-0 first:pt-0 ${visual ? "md:grid-cols-[minmax(0,1fr)_270px] md:items-center" : ""}`}>
      <div>
        <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-blue-700">{change.kind === "feature" ? "Verbesserung" : change.kind === "fix" ? "Fehlerbehebung" : "Technische Pflege"}</div>
        <h3 className="mt-2 text-base font-semibold text-slate-950">{change.title}</h3>
        <p className="mt-2 text-sm leading-6 text-slate-600">{change.summary}</p>
      </div>
      {visual ? <ReleaseImage src={visual} alt={visualMeta?.altText || change.title} /> : null}
    </article>
  );
}

function TechnicalDetails({ release, planningReferences }: { release: PlatformReleaseContent; planningReferences: PlatformReleasePlanningReference[] }) {
  const [showAllPullRequests, setShowAllPullRequests] = useState(false);
  const [showCommits, setShowCommits] = useState(false);
  const pullRequests = release.manifest.components.flatMap((component) => component.pullRequests.map((pullRequest) => ({ ...pullRequest, application: component.displayName })));
  const commits = release.manifest.components.flatMap((component) => component.commits.map((commit) => ({ ...commit, application: component.displayName })));
  const visiblePullRequests = showAllPullRequests ? pullRequests : pullRequests.slice(0, 3);
  const boardLink = (repository: string, number: number) => {
    const reference = planningReferences.find((item) => item.repository.toLowerCase() === repository.toLowerCase() && item.pullRequestNumber === number);
    return reference?.taskLinks.find((link) => link.type === "sub_issue") || reference?.taskLinks.find((link) => link.type === "deliverable") || null;
  };
  const downloadManifest = () => {
    const blob = new Blob([`${JSON.stringify(release.manifest, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `platform-release-${release.version}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-6 border-t border-slate-200 px-4 py-5 sm:px-5">
      <section>
        <h4 className="text-[11px] font-bold uppercase tracking-[0.08em] text-blue-700">Technische Releases</h4>
        <div className="mt-2 divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200">
          {release.manifest.components.map((component) => (
            <div key={component.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2.5 text-sm">
              <span className="font-semibold text-slate-800">{component.displayName} &nbsp;{release.version}</span>
              <ExternalAnchor href={platformReleaseReferenceUrl(component.release)} className="min-h-11 text-xs font-semibold sm:min-h-6"><SiGithub size={15} aria-hidden="true" />GitHub Release öffnen</ExternalAnchor>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h4 className="text-[11px] font-bold uppercase tracking-[0.08em] text-blue-700">Pull Requests</h4>
        <div className="mt-2 divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200">
          {visiblePullRequests.map((pullRequest) => {
            const planningLink = boardLink(pullRequest.repository, pullRequest.number);
            return (
              <div key={`${pullRequest.repository}-${pullRequest.number}`} className="grid gap-2 px-3 py-2.5 text-sm sm:grid-cols-[105px_minmax(0,1fr)_auto_auto] sm:items-center">
                <span className="text-xs font-semibold text-blue-700">{pullRequest.application}</span>
                <span className="min-w-0 truncate text-slate-600">{pullRequest.title}</span>
                <ExternalAnchor href={pullRequest.url} className="text-xs font-semibold"><SiGithub size={14} />PR #{pullRequest.number}</ExternalAnchor>
                {planningLink ? <Link href={taskDetailHrefWithReturnTo(planningLink.href, `/team/platform-releases/${encodeURIComponent(release.version)}`)} title={planningLink.title} className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-blue-700 hover:underline">Founder Board{planningLink.issueNumber ? ` #${planningLink.issueNumber}` : ""} <ExternalLink size={12} /></Link> : <span className="hidden sm:block" />}
              </div>
            );
          })}
          {pullRequests.length > 3 ? <button type="button" onClick={() => setShowAllPullRequests((open) => !open)} className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50">{showAllPullRequests ? "Weniger Pull Requests anzeigen" : `Alle ${pullRequests.length} Pull Requests anzeigen`}<ChevronRight size={16} className={showAllPullRequests ? "rotate-90" : ""} /></button> : null}
        </div>
      </section>

      <section>
        <h4 className="text-[11px] font-bold uppercase tracking-[0.08em] text-blue-700">Commits</h4>
        <div className="mt-2 overflow-hidden rounded-lg border border-slate-200">
          <button type="button" onClick={() => setShowCommits((open) => !open)} className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50">{commits.length} Commits anzeigen<ChevronRight size={16} className={showCommits ? "rotate-90" : ""} /></button>
          {showCommits ? <div className="divide-y divide-slate-100 border-t border-slate-200">{commits.map((commit) => <a key={`${commit.application}-${commit.sha}`} href={commit.url} target="_blank" rel="noreferrer" className="grid gap-1 px-3 py-2 text-xs hover:bg-slate-50 sm:grid-cols-[105px_70px_minmax(0,1fr)]"><span className="font-semibold text-blue-700">{commit.application}</span><code className="text-slate-500">{commit.sha.slice(0, 7)}</code><span className="truncate text-slate-600">{commit.message}</span></a>)}</div> : null}
        </div>
      </section>

      <section>
        <h4 className="text-[11px] font-bold uppercase tracking-[0.08em] text-blue-700">Deployment-Nachweise</h4>
        <div className="mt-2 divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200">
          {release.manifest.components.map((component) => <div key={component.key} className="grid gap-2 px-3 py-2.5 text-xs sm:grid-cols-[105px_180px_minmax(0,1fr)_auto] sm:items-center"><span className="font-semibold text-blue-700">{component.displayName}</span>{component.deploymentRun ? <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700"><CheckCircle2 size={14} />Nachweis verfügbar</span> : <span className="inline-flex items-center gap-1.5 font-semibold text-slate-500"><MinusCircle size={14} />Kein Nachweis verfügbar</span>}<span className="font-mono text-slate-500">Ziel-SHA {component.targetSha.slice(0, 7)}</span>{component.deploymentRun ? <ExternalAnchor href={platformReleaseReferenceUrl(component.deploymentRun)} className="font-semibold">Run öffnen</ExternalAnchor> : <span />}</div>)}
        </div>
      </section>

      <button type="button" onClick={downloadManifest} className="flex w-full items-center justify-between gap-4 rounded-lg border border-slate-200 px-3 py-3 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50">
        <span className="inline-flex items-center gap-2"><Download size={16} />Manifest v{release.manifest.schemaVersion} herunterladen</span>
        <span className="min-w-0 truncate font-mono text-xs font-normal text-slate-500">Digest&nbsp; sha256:{release.manifestDigest.slice(0, 16)}…</span>
      </button>
    </div>
  );
}

export function PlatformReleaseDetail({ release, referenceState, onRetryReferences, onReloadRelease, technicalInitiallyOpen = false }: Props) {
  const references: PlatformReleaseReferenceState = referenceState ?? ("planningReferences" in release
    ? { status: "ready", planningReferences: release.planningReferences } : { status: "not-loaded" });

  const planningState = usePlanningBusinessState();
  const [allChangesOpen, setAllChangesOpen] = useState(false);
  const [technicalOpen, setTechnicalOpen] = useState(technicalInitiallyOpen);
  const highlights = highlightedChanges(release);
  const visibleHighlights = highlights.slice(0, 3);
  const visibleHighlightIds = new Set(visibleHighlights.map((change) => change.id));
  const remainingChanges = release.manifest.changes.filter((change) => !visibleHighlightIds.has(change.id));
  const { notificationId, version, seenAt } = release;

  useEffect(() => {
    if (!planningState || seenAt || !notificationId) return;
    const markVisible = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", markVisible);
      void planningState.markPlatformReleaseSeen(version, notificationId);
    };
    document.addEventListener("visibilitychange", markVisible);
    markVisible();
    return () => document.removeEventListener("visibilitychange", markVisible);
  }, [planningState, notificationId, seenAt, version]);

  return (
    <div className="mx-auto max-w-[1190px] px-4 py-6 sm:px-8 lg:py-8">
      <div className="grid gap-10 lg:grid-cols-[215px_minmax(0,1fr)]">
        <article className="min-w-0 lg:col-start-2 lg:row-start-1">
          <header className="border-b border-slate-200 pb-8">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-[0.08em] text-blue-700">
              <span>{releaseKindLabel(release)} {release.version}</span><span className="text-slate-400">•</span><span className="normal-case tracking-normal text-slate-500">{formatReleaseDate(release.publishedAt)}</span>
            </div>
            <h1 className="mt-3 max-w-3xl break-words text-[24px] font-semibold leading-[1.18] tracking-tight text-slate-950 sm:text-4xl sm:leading-tight">{releaseTitle(release)}</h1>
            <p className="mt-4 max-w-3xl break-words text-base leading-7 text-slate-600">{release.summary}</p>
            <ul className="mt-5 space-y-2 text-sm leading-6 text-slate-600">
              {highlights.slice(0, 6).map((change) => <li key={change.id} className="flex gap-3"><span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-600" /><span>{change.title}</span></li>)}
            </ul>
          </header>

          <section className="pt-7">
            <h2 className="text-xl font-semibold text-slate-950">Was sich verbessert hat</h2>
            <div className="mt-6">{visibleHighlights.map((change) => <ChangeEntry key={change.id} release={release} change={change} />)}</div>
          </section>

          {remainingChanges.length ? <div className="mt-1 overflow-hidden rounded-xl border border-slate-200 bg-white">
            <button type="button" onClick={() => setAllChangesOpen((open) => !open)} aria-expanded={allChangesOpen} className="flex w-full items-center justify-between gap-4 px-4 py-4 text-left hover:bg-slate-50 sm:px-5">
              <span><span className="block text-sm font-semibold text-blue-800">Alle Änderungen und Fehlerbehebungen anzeigen</span><span className="mt-1 block text-xs text-slate-500">{remainingChanges.length} weitere Einträge</span></span>
              <ChevronDown size={18} className={`shrink-0 text-blue-700 transition ${allChangesOpen ? "rotate-180" : ""}`} />
            </button>
            {allChangesOpen ? <div className="border-t border-slate-200 px-4 py-2 sm:px-5">{remainingChanges.map((change) => <ChangeEntry key={change.id} release={release} change={change} />)}</div> : null}
          </div> : null}

          <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 bg-white">
            <button type="button" onClick={() => setTechnicalOpen((open) => !open)} aria-expanded={technicalOpen} className="flex w-full items-center justify-between gap-4 px-4 py-4 text-left hover:bg-slate-50 sm:px-5">
              <span className="flex min-w-0 items-start gap-3"><Code2 size={18} className="mt-0.5 shrink-0 text-blue-700" /><span><span className="block text-sm font-semibold text-slate-950">Technische Details &amp; GitHub</span><span className="mt-1 block text-xs text-slate-500">PRs, Commits, Releases und Deployment-Nachweise</span></span></span>
              <ChevronDown size={18} className={`shrink-0 text-blue-700 transition ${technicalOpen ? "rotate-180" : ""}`} />
            </button>
            {technicalOpen ? <TechnicalDetails release={release} planningReferences={references.status === "ready" ? references.planningReferences : []} /> : null}
          </div>
        </article>
        <aside aria-label="Release-Metadaten und Planung" className="min-w-0 lg:col-start-1 lg:row-start-1 lg:border-r lg:border-slate-200 lg:pr-6">
          <div className="hidden lg:block">
            <div className="text-xs font-medium text-slate-500">Version</div>
            <div className="mt-1 text-xl font-semibold text-slate-950">{release.version}</div>
            <div className="mt-7 text-xs font-medium text-slate-500">Veröffentlicht am</div>
            <div className="mt-1 text-sm font-semibold text-slate-800">{formatReleaseDate(release.publishedAt)}</div>
            <div className="mt-7 space-y-3 border-t border-slate-200 pt-5">
              <div className="text-xs font-medium text-slate-500">Betroffene Anwendungen</div>
              {release.manifest.components.map((component) => <div key={component.key}><ExternalAnchor href={component.productionUrl} className="text-sm font-semibold">{component.displayName}</ExternalAnchor><div className="mt-0.5 truncate text-xs text-slate-500">{new URL(component.productionUrl).host}</div></div>)}
            </div>
          </div>
          <div className="lg:mt-7"><PlanningLinks version={release.version} state={references} onRetry={onRetryReferences} onReload={onReloadRelease} /></div>
        </aside>
      </div>
    </div>
  );
}
