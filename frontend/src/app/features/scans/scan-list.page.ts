import { DatePipe } from '@angular/common';
import { Component, inject, input, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { apiErrorMessage } from '../../core/services/base-api.service';
import { StatusBadge } from '../../shared/components/badges';
import { DialogComponent } from '../../shared/components/dialog';
import { PageState, Pagination } from '../../shared/components/page-state';
import { PagingInfo, Project, Scan, ScanStatus, Target } from '../../shared/models/api.models';
import { ProjectsApi, ScansApi, TargetsApi } from '../api.services';
import { PHASES } from './scan-detail.page';

type TabKey = 'all' | 'active' | 'done' | 'failed' | 'cancelled';
const TABS: { key: TabKey; filter: { status?: ScanStatus; isActive?: boolean } }[] = [
  { key: 'all', filter: {} },
  { key: 'active', filter: { isActive: true } },
  { key: 'done', filter: { status: 'Completed' } },
  { key: 'failed', filter: { status: 'Failed' } },
  { key: 'cancelled', filter: { status: 'Cancelled' } },
];
const ACTIVE: ScanStatus[] = ['Pending', 'Queued', 'Running', 'Cancelling'];

// W14 Scans: history of every scan the user can see, filterable by status, project and target.
@Component({
  selector: 'app-scan-list',
  imports: [RouterLink, TranslocoPipe, DatePipe, PageState, Pagination, StatusBadge, DialogComponent],
  styles: `.srow:hover td { background: rgb(255 255 255 / 0.55); }`,
  template: `
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 class="page-title">{{ 'nav.scans' | transloco }}</h1>
          <p class="mt-1 text-sm text-ink-muted">{{ 'scans.listSubtitle' | transloco }}</p>
        </div>
        @if (canScan) {
          <a routerLink="/scans/new" class="btn btn-primary h-9 rounded-lg">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
            {{ 'nav.newScan' | transloco }}
          </a>
        }
      </div>
      @if (actionError()) {
        <div role="alert" class="px-4 py-3 rounded-xl bg-danger-bg text-danger text-sm">{{ actionError()! | transloco }}</div>
      }

      @if (counts()['all'] === 0 && !filtered()) {
        <section class="glass flex flex-col items-center gap-3 px-6 py-14 text-center">
          <h2 class="text-xl font-semibold">{{ 'scans.emptyTitle' | transloco }}</h2>
          <p class="max-w-[460px] text-sm leading-[22px] text-ink-muted">{{ 'scans.emptyBody' | transloco }}</p>
          <span class="flex flex-wrap justify-center gap-2.5">
            @if (canScan) { <a routerLink="/scans/new" class="btn btn-primary h-10 rounded-[10px]">{{ 'nav.newScan' | transloco }}</a> }
            <a routerLink="/projects" class="btn h-10 rounded-[10px]">{{ 'scans.openProjects' | transloco }}</a>
          </span>
        </section>
      } @else {
        <section class="glass overflow-hidden">
          <div class="flex flex-wrap items-center gap-2.5 px-5 py-3.5">
            <div role="group" [attr.aria-label]="'common.status' | transloco" class="flex flex-wrap p-[3px] rounded-[10px] bg-black/[.06]">
              @for (t of tabs; track t.key) {
                <button type="button" class="min-h-8 px-3 rounded-lg text-[13px] cursor-pointer" [attr.aria-pressed]="tab() === t.key"
                  [class]="tab() === t.key ? 'bg-white font-semibold shadow-sm' : 'text-ink-muted hover:text-ink'" (click)="setTab(t.key)">
                  {{ 'scans.tab_' + t.key | transloco }} <span class="text-ink-muted">{{ counts()[t.key] ?? '' }}</span>
                </button>
              }
            </div>
            <span class="flex-1"></span>
            <label class="flex items-center gap-2 text-[13px] text-ink-muted">{{ 'nav.projects' | transloco }}
              <select #projSel class="h-9 px-2.5 rounded-lg border border-line bg-white text-sm text-ink max-w-[200px]" [value]="projectFilter() ?? ''" (change)="setProject(projSel.value)">
                <option value="">{{ 'projects.tabAll' | transloco }}</option>
                @for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }
              </select>
            </label>
            <label class="flex items-center gap-2 text-[13px] text-ink-muted">{{ 'scans.target' | transloco }}
              <select #tgtSel class="h-9 px-2.5 rounded-lg border border-line bg-white text-sm text-ink max-w-[200px]" [value]="targetFilter() ?? ''" (change)="setTarget(tgtSel.value)">
                <option value="">{{ 'projects.tabAll' | transloco }}</option>
                @for (t of targets(); track t.id) { <option [value]="t.id">{{ t.name }}</option> }
              </select>
            </label>
          </div>

          <app-page-state [loading]="loading()" [error]="error()" (retry)="load()">
            @if (items().length > 0) {
              <div class="overflow-x-auto">
                <table class="table">
                  <thead>
                    <tr class="text-left text-xs text-ink-muted">
                      <th scope="col" class="pl-5">{{ 'scans.colScan' | transloco }}</th>
                      <th scope="col">{{ 'scans.colProjectTarget' | transloco }}</th>
                      <th scope="col">{{ 'common.status' | transloco }}</th>
                      <th scope="col">{{ 'scans.progress' | transloco }}</th>
                      <th scope="col">{{ 'scans.findings' | transloco }}</th>
                      <th scope="col">{{ 'scans.colStarted' | transloco }}</th>
                      <th scope="col" class="pr-5"><span class="sr-only">{{ 'scans.colActions' | transloco }}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (s of items(); track s.id) {
                      <tr class="srow">
                        <td class="pl-5 w-16"><a [routerLink]="['/scans', s.id]" class="font-mono text-[13px] font-semibold" [attr.aria-label]="'scans.titleOn' | transloco: { target: s.targetName }">#{{ shortId(s) }}</a></td>
                        <td class="max-w-0 w-[26%]">
                          <span class="flex flex-col min-w-0"><b class="font-medium">{{ s.projectName }}</b>
                            <span class="font-mono text-xs text-ink-muted truncate">{{ host(s) }}</span></span>
                        </td>
                        <td class="w-28"><app-status-badge [status]="s.status" /></td>
                        <td class="max-w-0 w-[24%]">
                          @if (s.status === 'Completed') {
                            <span class="text-xs text-ink-muted">{{ 'scans.doneUrls' | transloco: { count: s.totalUrls } }}</span>
                          } @else {
                            <span class="flex flex-col gap-1 min-w-0">
                              <span class="flex justify-between gap-2 text-xs text-ink-muted">
                                <span class="truncate">@switch (s.status) {
                                  @case ('Queued') { {{ 'scans.waitingWorker' | transloco }} }
                                  @case ('Pending') { {{ 'scans.waitingWorker' | transloco }} }
                                  @case ('Failed') { {{ s.errorMessageSafe ?? ('scanStatus.Failed' | transloco) }} }
                                  @case ('Cancelled') { {{ 'scans.cancelledPartial' | transloco }} }
                                  @default { {{ 'scans.phaseOf' | transloco: { n: phaseIndex(s) + 1, phase: ('scans.phase_' + phases[phaseIndex(s)].key | transloco) } }} }
                                }</span>
                                @if (s.status !== 'Queued' && s.status !== 'Pending') { <b class="text-ink font-semibold">{{ s.progressPercent }}%</b> }
                              </span>
                              <span aria-hidden="true" class="h-1.5 rounded-full bg-black/[.07] overflow-hidden">
                                <span class="block h-1.5 rounded-full" [style.width.%]="s.progressPercent"
                                  [class]="s.status === 'Failed' ? 'bg-danger' : s.status === 'Cancelled' ? 'bg-ink-muted' : 'bg-run'"></span>
                              </span>
                            </span>
                          }
                        </td>
                        <td class="w-28 whitespace-nowrap">
                          @if (isActive(s) && s.totalFindings === 0) { <b class="font-semibold">0</b> }
                          @else if (s.status === 'Queued' || s.status === 'Pending') { <span class="text-ink-muted">—</span> }
                          @else { <b class="font-semibold">{{ s.totalFindings }}</b> }
                          @if (s.newFindingCount > 0) { <span class="text-xs text-danger"> {{ 'scans.newCount' | transloco: { count: s.newFindingCount } }}</span> }
                          @if (isActive(s) && s.status !== 'Queued' && s.status !== 'Pending') { <span class="text-xs text-ink-muted"> {{ 'scans.provisional' | transloco }}</span> }
                        </td>
                        <td class="w-32 whitespace-nowrap">
                          <span class="flex flex-col"><span class="text-[13px]">{{ (s.startedAt ?? s.createdAt) | date: 'dd/MM HH:mm' }}</span>
                            @if (minutes(s); as m) { <span class="text-xs text-ink-muted">{{ 'scans.minutes' | transloco: { min: m } }}</span> }</span>
                        </td>
                        <td class="pr-5 w-px whitespace-nowrap text-right">
                          @switch (s.status) {
                            @case ('Queued') {
                              @if (canScan) { <button type="button" class="btn h-[30px] px-3 rounded-lg text-[13px]" (click)="toCancel.set(s)">{{ 'scans.actCancel' | transloco }}</button> }
                              @else { <a [routerLink]="['/scans', s.id]" class="btn h-[30px] px-3 rounded-lg text-[13px]">{{ 'scans.actView' | transloco }}</a> }
                            }
                            @case ('Pending') {
                              @if (canScan) { <button type="button" class="btn h-[30px] px-3 rounded-lg text-[13px]" (click)="toCancel.set(s)">{{ 'scans.actCancel' | transloco }}</button> }
                              @else { <a [routerLink]="['/scans', s.id]" class="btn h-[30px] px-3 rounded-lg text-[13px]">{{ 'scans.actView' | transloco }}</a> }
                            }
                            @case ('Running') { <a [routerLink]="['/scans', s.id]" class="btn h-[30px] px-3 rounded-lg text-[13px]">{{ 'scans.actFollow' | transloco }}</a> }
                            @case ('Cancelling') { <a [routerLink]="['/scans', s.id]" class="btn h-[30px] px-3 rounded-lg text-[13px]">{{ 'scans.actFollow' | transloco }}</a> }
                            @case ('Completed') { <a [routerLink]="['/scans', s.id]" class="btn h-[30px] px-3 rounded-lg text-[13px]">{{ 'scans.actResults' | transloco }}</a> }
                            @case ('Failed') {
                              @if (canScan) { <button type="button" class="btn h-[30px] px-3 rounded-lg text-[13px]" (click)="retry(s)">{{ 'scans.actRetry' | transloco }}</button> }
                              @else { <a [routerLink]="['/scans', s.id]" class="btn h-[30px] px-3 rounded-lg text-[13px]">{{ 'scans.actView' | transloco }}</a> }
                            }
                            @default { <a [routerLink]="['/scans', s.id]" class="btn h-[30px] px-3 rounded-lg text-[13px]">{{ 'scans.actView' | transloco }}</a> }
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <div class="px-5 pb-3"><app-pagination [paging]="paging()" (pageChange)="load($event)" /></div>
            } @else {
              <p class="px-5 py-10 text-center text-sm text-ink-muted">
                {{ 'scans.noneInFilter' | transloco }}
                <button type="button" class="ml-1 underline underline-offset-4 cursor-pointer" (click)="clearFilters()">{{ 'scans.showAll' | transloco }}</button>
              </p>
            }
          </app-page-state>
        </section>
      }

      <app-dialog [open]="!!toCancel()" [heading]="'scans.cancelTitle' | transloco" (closed)="toCancel.set(null)">
        <p class="text-sm">{{ 'scans.cancelBody' | transloco: { name: toCancel()?.targetName } }}</p>
        <div class="flex justify-end gap-2">
          <button type="button" class="btn" (click)="toCancel.set(null)">{{ 'common.cancel' | transloco }}</button>
          <button type="button" class="btn btn-danger" (click)="cancel()">{{ 'scans.cancel' | transloco }}</button>
        </div>
      </app-dialog>
    </div>
  `,
})
export class ScanListPage implements OnInit {
  private readonly api = inject(ScansApi);
  private readonly projectsApi = inject(ProjectsApi);
  private readonly targetsApi = inject(TargetsApi);
  private readonly router = inject(Router);
  /** Optional ?projectId= filter (bound from query params). */
  readonly projectId = input<string | undefined>(undefined);

  protected readonly canScan = inject(AuthService).hasPermission('Scan.Create');
  protected readonly tabs = TABS;
  protected readonly tab = signal<TabKey>('all');
  protected readonly projectFilter = signal<string | null>(null);
  protected readonly targetFilter = signal<string | null>(null);
  protected readonly projects = signal<Project[]>([]);
  protected readonly targets = signal<Target[]>([]);
  protected readonly counts = signal<Partial<Record<TabKey, number>>>({});
  protected readonly items = signal<Scan[]>([]);
  protected readonly paging = signal<PagingInfo | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly toCancel = signal<Scan | null>(null);
  private readonly now = Date.now();

  ngOnInit(): void {
    this.projectFilter.set(this.projectId() ?? null);
    // shortcut: first 100 projects / targets only; switch to a searchable picker if workspaces get bigger.
    this.projectsApi.getAll({ page: 1, pageSize: 100, sortBy: 'name', sortDirection: 'Asc' }).subscribe({ next: (r) => this.projects.set(r.data ?? []) });
    this.loadTargets();
    this.refresh();
  }

  protected filtered(): boolean {
    return this.tab() !== 'all' || !!this.projectFilter() || !!this.targetFilter();
  }

  protected setTab(key: TabKey): void {
    this.tab.set(key);
    this.load(1);
  }

  protected setProject(id: string): void {
    this.projectFilter.set(id || null);
    this.targetFilter.set(null);
    this.loadTargets();
    this.refresh();
  }

  protected setTarget(id: string): void {
    this.targetFilter.set(id || null);
    this.refresh();
  }

  protected clearFilters(): void {
    this.tab.set('all');
    this.setProject('');
  }

  protected isActive(s: Scan): boolean {
    return ACTIVE.includes(s.status);
  }

  protected shortId(s: Scan): string {
    return s.id.slice(0, 6).toUpperCase();
  }

  protected host(s: Scan): string {
    try { return new URL(s.targetBaseUrl).host; } catch { return s.targetBaseUrl; }
  }

  /** Run time in minutes (finished, or so far), null before a worker picks it up. */
  protected minutes(s: Scan): number | null {
    if (!s.startedAt) return null;
    const end = s.completedAt ? Date.parse(s.completedAt) : this.now;
    return Math.max(1, Math.round((end - Date.parse(s.startedAt)) / 60000));
  }

  protected readonly phases = PHASES;
  /** Current phase from progress %, as on the scan detail page. */
  protected phaseIndex(s: Scan): number {
    return Math.max(0, PHASES.findIndex((ph) => s.progressPercent < ph.end));
  }

  private loadTargets(): void {
    this.targetsApi.getAll({ page: 1, pageSize: 100, projectId: this.projectFilter() ?? undefined }).subscribe({ next: (r) => this.targets.set(r.data ?? []) });
  }

  private baseFilter() {
    return { projectId: this.projectFilter() ?? undefined, targetId: this.targetFilter() ?? undefined };
  }

  /** Reload the list and the per-tab counts (filters changed). */
  private refresh(): void {
    this.load(1);
    for (const t of TABS)
      this.api.getAll({ page: 1, pageSize: 1, ...this.baseFilter(), ...t.filter }).subscribe({
        next: (r) => this.counts.update((c) => ({ ...c, [t.key]: r.paging?.totalItems ?? 0 })),
      });
  }

  protected load(page = 1): void {
    this.loading.set(true);
    this.error.set(null);
    const tab = TABS.find((t) => t.key === this.tab())!;
    this.api.getAll({ page, pageSize: 10, ...this.baseFilter(), ...tab.filter }).subscribe({
      next: (res) => {
        this.items.set(res.data ?? []);
        this.paging.set(res.paging);
        this.loading.set(false);
      },
      error: (err) => {
        this.error.set(apiErrorMessage(err));
        this.loading.set(false);
      },
    });
  }

  protected cancel(): void {
    const s = this.toCancel();
    this.toCancel.set(null);
    if (!s) return;
    this.actionError.set(null);
    this.api.cancel(s.id).subscribe({ next: () => this.refresh(), error: (err) => this.actionError.set(apiErrorMessage(err)) });
  }

  /** Retry = a new scan on the same target; the failed one stays as history. */
  protected retry(s: Scan): void {
    this.actionError.set(null);
    this.api.create(s.targetId).subscribe({
      next: (res) => res.data && this.router.navigate(['/scans', res.data.id]),
      error: (err) => this.actionError.set(apiErrorMessage(err)),
    });
  }
}
