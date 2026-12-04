import { DatePipe, LowerCasePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { apiErrorMessage } from '../../core/services/base-api.service';
import { StatusBadge } from '../../shared/components/badges';
import { DialogComponent } from '../../shared/components/dialog';
import { PageState } from '../../shared/components/page-state';
import { folderArt } from '../../shared/components/folder';
import { Project, Scan, ScanStatus, Target, Vulnerability, VulnerabilityStatus } from '../../shared/models/api.models';
import { ProjectsApi, ReportsApi, ScansApi, TargetsApi, VulnerabilitiesApi } from '../api.services';
import { ReportListPage } from '../reports/report-list.page';
import { VulnListPage } from '../vulnerabilities/vuln-list.page';
import { ProjectFormComponent } from './project-form.component';

const CLOSED: VulnerabilityStatus[] = ['Resolved', 'FalsePositive', 'AcceptedRisk'];

type Tab = 'overview' | 'targets' | 'scans' | 'vulns' | 'reports';

// W04 Project detail.
@Component({
  selector: 'app-project-detail',
  imports: [RouterLink, NgTemplateOutlet, LowerCasePipe, TranslocoPipe, DatePipe, PageState, StatusBadge, DialogComponent, ProjectFormComponent, VulnListPage, ReportListPage],
  template: `
    <app-page-state [loading]="loading()" [error]="error()" (retry)="load()">
      @if (project(); as p) {
        <div class="flex flex-col gap-5">
          <div class="relative pt-10">
            <div aria-hidden="true" class="hero-art"><img [src]="art(p)" alt="" /></div>
            <section class="hero p-6 flex flex-wrap items-center gap-5" [attr.aria-label]="p.name">
              <span class="grid place-items-center size-14 shrink-0 rounded-2xl bg-ink text-white text-xl font-bold" aria-hidden="true">{{ p.name.slice(0, 2).toUpperCase() }}</span>
              <div class="min-w-0 flex-[1_1_320px] flex flex-col gap-1.5">
                <div class="flex flex-wrap items-center gap-2.5">
                  <h1 class="text-[28px] leading-[34px] font-semibold tracking-[-0.02em]">{{ p.name }}</h1>
                  <span class="px-2 py-0.5 rounded-md bg-ink/[.05] font-mono text-xs text-ink-muted">{{ p.code }}</span>
                  <span class="inline-flex items-center gap-1.5 px-2.5 py-[3px] rounded-full text-xs font-semibold"
                    [class]="p.status === 'Active' ? 'text-ok bg-ok-bg' : 'text-sev-info bg-sev-info-bg'">
                    <span aria-hidden="true" class="size-1.5 rounded-full bg-current"></span>{{ 'projectStatus.' + p.status | transloco }}</span>
                </div>
                <p class="text-sm text-ink-muted">
                  @if (p.description) { {{ p.description }} · }
                  @for (e of environments(); track e) { {{ 'environment.' + e | transloco }} · }
                  @if (p.ownerName) { {{ 'projects.owner' | transloco }} <b class="font-semibold text-ink">{{ p.ownerName }}</b> · }
                  {{ 'projects.createdOn' | transloco: { date: (p.createdDate | date: 'dd/MM/yyyy') } }}
                </p>
              </div>
              <span class="relative grid place-items-center size-16 shrink-0" role="img" [attr.aria-label]="'projects.riskAria' | transloco: { score: p.riskScore }">
                <svg viewBox="0 0 36 36" class="absolute inset-0 size-16 -rotate-90" aria-hidden="true">
                  <circle cx="18" cy="18" r="16.5" fill="none" stroke="currentColor" stroke-width="3" class="text-ink/10" />
                  <circle cx="18" cy="18" r="16.5" fill="none" stroke="currentColor" stroke-width="3" class="text-sev-high" pathLength="100" [attr.stroke-dasharray]="p.riskScore + ' 100'" />
                </svg>
                <span class="relative flex flex-col items-center justify-center size-[52px] rounded-full bg-white leading-none">
                  <b class="text-lg text-sev-high-ink">{{ p.riskScore }}</b><span class="mt-0.5 text-[9px] text-ink-muted">{{ 'projects.riskShort' | transloco }}</span>
                </span>
              </span>
              <div class="flex flex-wrap gap-2">
                @if (canEdit) {
                  <button type="button" class="btn h-10 px-3.5 rounded-[10px] bg-white" (click)="editOpen.set(true)">
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
                    {{ 'common.edit' | transloco }}</button>
                }
                @if (canScan) {
                  <a routerLink="/scans/new" [queryParams]="{ projectId: p.id }" class="btn btn-primary h-10 rounded-[10px] font-semibold">
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4l12 8-12 8z" /></svg>
                    {{ 'projects.runScan' | transloco }}</a>
                }
              </div>
              <dl class="basis-full grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3 pt-[18px] border-t border-ink/[.08]">
                <div><dt class="text-xs text-ink-muted">{{ 'nav.targets' | transloco }}</dt>
                  <dd class="stat">{{ targets().length }}
                    @if (needScope() > 0) { <span class="text-warn">· {{ 'projects.needScope' | transloco: { count: needScope() } }}</span> }</dd></div>
                <div><dt class="text-xs text-ink-muted">{{ 'dashboard.openVulns' | transloco }}</dt>
                  <dd class="stat">{{ p.openVulnerabilityCount }}
                    @if (criticalOpen() > 0) { <span class="text-sev-critical">· {{ 'projects.criticalCount' | transloco: { count: criticalOpen() } }}</span> }</dd></div>
                <div><dt class="text-xs text-ink-muted">{{ 'projects.lastScanLabel' | transloco }}</dt>
                  <dd class="stat">@if (lastScan(); as d) { {{ dayKey(d) ? (dayKey(d)! | transloco) : (d | date: 'dd/MM HH:mm') }} } @else { {{ 'projects.neverScanned' | transloco }} }
                    @if (anyRunning()) { <span class="text-run">· {{ 'projects.scanning' | transloco }}</span> }</dd></div>
                <div><dt class="text-xs text-ink-muted">{{ 'projects.resolved' | transloco }}</dt><dd class="stat">{{ resolvedCount() }}</dd></div>
              </dl>
            </section>
          </div>

          <div role="tablist" [attr.aria-label]="p.name" class="flex gap-1 border-b border-line overflow-x-auto">
            @for (t of tabs; track t) {
              <button type="button" role="tab" class="-mb-px flex items-center gap-2 min-h-[42px] px-3.5 border-b-2 text-sm whitespace-nowrap cursor-pointer" [attr.aria-selected]="tab() === t"
                [class]="tab() === t ? 'border-ink font-semibold' : 'border-transparent text-ink-muted hover:text-ink'" (click)="tab.set(t)">
                {{ 'projects.tab_' + t | transloco }}
                @if (tabCount(t) !== null) { <span class="px-[7px] py-px rounded-full bg-ink/[.06] text-xs font-normal">{{ tabCount(t) }}</span> }
              </button>
            }
          </div>

          @if (actionError()) {
            <div role="alert" class="px-4 py-3 rounded-xl bg-danger-bg text-danger text-sm">{{ actionError()! | transloco }}</div>
          }

          @switch (tab()) {
            @case ('overview') {
              <section class="glass p-[18px] max-w-2xl"><ng-container *ngTemplateOutlet="activity" /></section>
            }
            @case ('targets') {
              <div class="flex flex-wrap gap-5 items-start">
                <div class="flex-[3_1_560px] min-w-0 flex flex-col gap-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <p class="text-sm text-ink-muted [&_b]:font-semibold [&_b]:text-ok" [innerHTML]="'targets.addHint' | transloco"></p>
                    @if (canEdit) {
                      <a [routerLink]="['/projects', p.id, 'targets', 'new']" class="btn h-[38px] px-3.5 rounded-[10px] border-ink bg-transparent font-semibold">
                        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
                        {{ 'targets.new' | transloco }}</a>
                    }
                  </div>
                  <ul class="flex flex-col gap-3">
                    @for (t of targets(); track t.id) {
                      @if (t.isAuthorized) {
                        <li class="glass p-[18px] flex flex-col gap-3.5">
                          <div class="flex flex-wrap items-center gap-3">
                            <div class="min-w-0 flex-[1_1_260px] flex flex-col">
                              <a [routerLink]="['/projects', p.id, 'targets', t.id, 'edit']" class="font-mono text-sm font-semibold break-all hover:underline">{{ t.baseUrl }}</a>
                              <span class="text-xs text-ink-muted">{{ t.name }} ·
                                @if (t.authorizedByName) { {{ 'targets.confirmedByName' | transloco: { env: ('environment.' + t.environment | transloco), name: t.authorizedByName, date: (t.authorizedAt | date: 'dd/MM') } }} }
                                @else { {{ 'targets.confirmedBy' | transloco: { env: ('environment.' + t.environment | transloco), date: (t.createdDate | date: 'dd/MM') } }} }</span>
                            </div>
                            @if (t.isEnabled) {
                              <span class="inline-flex items-center gap-1.5 px-2.5 py-[3px] rounded-full text-xs font-semibold whitespace-nowrap text-ok bg-ok-bg">
                                <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10" /></svg>
                                {{ 'targets.scopeConfirmed' | transloco }}</span>
                            } @else {
                              <span class="px-2.5 py-[3px] rounded-full text-xs font-semibold text-sev-info bg-sev-info-bg">{{ 'targets.disabledTag' | transloco }}</span>
                            }
                          </div>
                          <div class="flex flex-wrap items-center gap-1.5 text-xs">
                            <span class="mr-1 text-ink-muted">{{ 'targets.allow' | transloco }}</span>
                            @for (path of t.allowedPaths; track path) { <span class="px-2 py-[3px] rounded-md bg-ink/[.06] font-mono">{{ path }}</span> }
                            @if (t.excludedPaths.length) {
                              <span class="ml-2.5 mr-1 text-ink-muted">{{ 'targets.exclude' | transloco }}</span>
                              @for (path of t.excludedPaths; track path) { <span class="px-2 py-[3px] rounded-md bg-ink/[.035] font-mono text-ink-muted line-through">{{ path }}</span> }
                            }
                          </div>
                          <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-ink/[.06] text-[13px] text-ink-muted">
                            <span class="inline-flex items-center gap-2">
                              @if (runningByTarget()[t.id]; as run) {
                                <a [routerLink]="['/scans', run.id]" class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-run-bg text-run text-xs font-semibold">
                                  <span class="size-1.5 rounded-full bg-current animate-pulse" aria-hidden="true"></span>{{ 'projects.scanningPct' | transloco: { id: run.id.slice(0, 6), pct: run.progressPercent } }}</a>
                              }
                              {{ 'targets.openCount' | transloco: { count: openByTarget()[t.id] ?? 0 } }}
                            </span>
                            <span class="flex gap-3 text-ink">
                              @if (canEdit) { <a [routerLink]="['/projects', p.id, 'targets', t.id, 'edit']" class="underline underline-offset-[3px]">{{ 'common.edit' | transloco }}</a> }
                              @if (canScan && t.isEnabled) { <a routerLink="/scans/new" [queryParams]="{ targetId: t.id }" class="underline underline-offset-[3px]">{{ 'projects.runScan' | transloco }}</a> }
                            </span>
                          </div>
                        </li>
                      } @else {
                        <li class="rounded-xl border border-sev-medium-bar/50 bg-warn-bg/50 p-[18px] flex flex-col gap-3.5">
                          <div class="flex flex-wrap items-center gap-3">
                            <div class="min-w-0 flex-[1_1_260px] flex flex-col">
                              <span class="font-mono text-sm font-semibold break-all">{{ t.baseUrl }}</span>
                              <span class="text-xs text-warn">{{ 'targets.unconfirmedHint' | transloco }}</span>
                            </div>
                            @if (canEdit) {
                              <a [routerLink]="['/projects', p.id, 'targets', t.id, 'edit']" class="btn h-9 px-3.5 rounded-[10px] border-transparent bg-warn text-white hover:bg-warn/90 text-[13px] font-semibold">{{ 'targets.confirmScope' | transloco }}</a>
                            }
                          </div>
                          <div class="flex flex-wrap items-center gap-1.5 text-xs">
                            <span class="mr-1 text-warn">{{ 'targets.allow' | transloco }}</span>
                            @for (path of t.allowedPaths; track path) { <span class="px-2 py-[3px] rounded-md bg-white border border-sev-medium-bar/50 font-mono text-ink-muted">{{ path }}</span> }
                          </div>
                        </li>
                      }
                    } @empty {
                      <li class="glass p-8 text-center text-ink-muted">{{ 'targets.empty' | transloco }}</li>
                    }
                  </ul>
                </div>
                <aside class="glass flex-[1_1_280px] min-w-0 p-[18px]"><ng-container *ngTemplateOutlet="activity" /></aside>
              </div>
            }
            @case ('vulns') { <app-vuln-list [projectId]="p.id" /> }
            @case ('reports') { <app-report-list [projectId]="p.id" /> }
            @case ('scans') {
              <section class="glass overflow-x-auto">
                <table class="table">
                  <thead><tr><th>{{ 'scans.target' | transloco }}</th><th>{{ 'common.status' | transloco }}</th>
                    <th>{{ 'scans.findings' | transloco }}</th><th>{{ 'common.createdDate' | transloco }}</th></tr></thead>
                  <tbody>
                    @for (s of scans(); track s.id) {
                      <tr>
                        <td><a [routerLink]="['/scans', s.id]" class="font-medium hover:underline">{{ s.targetName }}</a><div class="mono">{{ s.targetBaseUrl }}</div></td>
                        <td><app-status-badge [status]="s.status" /></td>
                        <td>{{ s.totalFindings }}</td>
                        <td class="whitespace-nowrap">{{ s.createdAt | date: 'dd/MM HH:mm' }}</td>
                      </tr>
                    } @empty {
                      <tr><td colspan="4" class="text-center text-ink-muted">{{ 'dashboard.noScans' | transloco }}</td></tr>
                    }
                  </tbody>
                </table>
              </section>
            }
          }

          <ng-template #activity>
            <h2 class="mb-3.5 text-[15px] font-semibold">{{ 'projects.recentActivity' | transloco }}</h2>
            <ol class="flex flex-col gap-3.5 text-[13px] leading-[19px]">
              @for (s of scans().slice(0, 5); track s.id) {
                <li class="flex gap-2.5">
                  <span aria-hidden="true" class="mt-1 size-2.5 shrink-0 rounded-full ring-[3px]" [class]="dot(s.status)"></span>
                  <a [routerLink]="['/scans', s.id]" class="min-w-0 hover:underline">
                    <b>Scan #{{ s.id.slice(0, 6) }}</b> {{ 'projects.activityScan' | transloco: { target: s.targetName, status: ('scanStatus.' + s.status | transloco) } }}
                    <span class="block text-ink-muted">{{ s.createdAt | date: 'HH:mm' }} {{ dayKey(s.createdAt) ? (dayKey(s.createdAt)! | transloco | lowercase) : (s.createdAt | date: 'dd/MM') }} · {{ 'scans.findingCount' | transloco: { count: s.totalFindings } }}</span>
                  </a>
                </li>
              } @empty {
                <li class="text-ink-muted">{{ 'dashboard.noScans' | transloco }}</li>
              }
            </ol>
          </ng-template>

          <app-dialog [open]="editOpen()" [heading]="'projects.edit' | transloco" (closed)="editOpen.set(false)">
            @if (editOpen()) { <app-project-form [project]="p" (saved)="onProjectSaved($event)" (cancelled)="editOpen.set(false)" /> }
          </app-dialog>
        </div>
      }
    </app-page-state>
  `,
  // Hero from the W04 canvas: the project's art peeks above the glass card through a folder-tab notch.
  styles: `
    .hero-art { position: absolute; inset: 0 0 auto 0; height: 150px; border-radius: 24px; overflow: hidden; box-shadow: 0 0 0 0.5px rgb(0 0 0 / 0.1);
      clip-path: path('M0 64A24 24 0 0 1 24 40L190 40C218 40 222 0 252 0L4000 0L4000 150L0 150Z'); }
    .hero-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .hero { position: relative; border-radius: 24px; border: 1px solid rgb(255 255 255 / 0.85);
      background: linear-gradient(180deg, rgb(255 255 255 / 0.5) 0%, rgb(252 252 252 / 0.9) 45%); backdrop-filter: blur(22px) saturate(1.5);
      box-shadow: inset 0 1.5px 0 rgb(255 255 255 / 0.95), 0 0 0 0.5px rgb(0 0 0 / 0.1), 0 18px 40px -18px rgb(10 12 20 / 0.35); }
    .stat { font-size: 22px; font-weight: 600; letter-spacing: -0.02em; }
    .stat span { font-size: 12px; font-weight: 500; letter-spacing: 0; }
  `,
})
export class ProjectDetailPage implements OnInit {
  private readonly projectsApi = inject(ProjectsApi);
  private readonly targetsApi = inject(TargetsApi);
  private readonly scansApi = inject(ScansApi);
  private readonly vulnApi = inject(VulnerabilitiesApi);
  private readonly reportsApi = inject(ReportsApi);
  private readonly auth = inject(AuthService);
  protected readonly canEdit = this.auth.hasPermission('Project.Update');
  protected readonly canScan = this.auth.hasPermission('Scan.Create');
  protected readonly tabs: Tab[] = ['overview', 'targets', 'scans', 'vulns', 'reports'];

  readonly id = input.required<string>();
  protected readonly project = signal<Project | null>(null);
  protected readonly targets = signal<Target[]>([]);
  protected readonly scans = signal<Scan[]>([]);
  protected readonly tab = signal<Tab>('targets');
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly editOpen = signal(false);

  protected readonly needScope = computed(() => this.targets().filter((t) => t.isEnabled && !t.isAuthorized).length);
  // shortcut: counts come from the first 100 vulnerabilities of the project; add a count API if projects grow past that.
  protected readonly vulns = signal<Vulnerability[]>([]);
  protected readonly openVulns = computed(() => this.vulns().filter((v) => !CLOSED.includes(v.status)));
  protected readonly criticalOpen = computed(() => this.openVulns().filter((v) => v.severity === 'Critical').length);
  protected readonly resolvedCount = computed(() => this.vulns().filter((v) => v.status === 'Resolved').length);
  protected readonly openByTarget = computed(() =>
    this.openVulns().reduce<Partial<Record<string, number>>>((m, v) => ({ ...m, [v.targetId]: (m[v.targetId] ?? 0) + 1 }), {}));
  protected readonly runningByTarget = computed(() =>
    Object.fromEntries(this.scans().filter((s) => s.status === 'Running' || s.status === 'Queued').map((s) => [s.targetId, s])) as Partial<Record<string, Scan>>);
  protected readonly anyRunning = computed(() => this.scans().some((s) => s.status === 'Running' || s.status === 'Queued'));
  protected readonly environments = computed(() => [...new Set(this.targets().map((t) => t.environment))]);
  protected readonly reportCount = signal<number | null>(null);
  protected readonly lastScan = computed(() => this.scans()[0]?.createdAt ?? null);

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.projectsApi.getById(this.id()).subscribe({
      next: (res) => {
        this.project.set(res.data);
        this.loading.set(false);
        this.loadTargets();
        this.scansApi.getAll({ projectId: this.id(), pageSize: 100 }).subscribe({ next: (r) => this.scans.set(r.data ?? []) });
        this.vulnApi.getAll({ projectId: this.id(), pageSize: 100 }).subscribe({ next: (r) => this.vulns.set(r.data ?? []) });
        this.reportsApi.getAll({ projectId: this.id(), pageSize: 1 }).subscribe({ next: (r) => this.reportCount.set(r.paging?.totalItems ?? null) });
      },
      error: (err) => {
        this.error.set(apiErrorMessage(err));
        this.loading.set(false);
      },
    });
  }

  protected onProjectSaved(p: Project): void {
    this.editOpen.set(false);
    this.project.update((old) => old && { ...old, code: p.code, name: p.name, description: p.description, status: p.status });
  }

  protected tabCount(t: Tab): number | null {
    if (t === 'targets') return this.targets().length;
    if (t === 'scans') return this.scans().length;
    if (t === 'vulns') return this.project()?.openVulnerabilityCount ?? null;
    if (t === 'reports') return this.reportCount();
    return null;
  }

  /** i18n key for today/yesterday in local time, else null (caller shows a date). */
  protected dayKey(iso: string): string | null {
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
    return days === 0 ? 'users.today' : days === 1 ? 'users.yesterday' : null;
  }

  protected dot(s: ScanStatus): string {
    return s === 'Completed' ? 'bg-ok ring-ok-bg' : s === 'Failed' ? 'bg-sev-high ring-sev-high-bg'
      : s === 'Running' || s === 'Queued' ? 'bg-run ring-run-bg' : 'bg-ink/30 ring-ink/[.06]';
  }

  protected art(p: Project): string {
    return folderArt(p.code); // same picture as the project's folder on the list
  }

  private loadTargets(): void {
    this.targetsApi.getAll({ projectId: this.id(), pageSize: 100 }).subscribe({
      next: (res) => this.targets.set(res.data ?? []),
      error: (err) => this.actionError.set(apiErrorMessage(err)),
    });
  }
}
