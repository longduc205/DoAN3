import { DatePipe } from '@angular/common';
import { Component, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { merge } from 'rxjs';
import { apiErrorMessage } from '../../core/services/base-api.service';
import { DialogComponent } from '../../shared/components/dialog';
import { PageState } from '../../shared/components/page-state';
import { Project, ScopeMode, Target, TargetEnvironment } from '../../shared/models/api.models';

type PathKind = 'allowedPaths' | 'excludedPaths';
import { ProjectsApi, TargetsApi } from '../api.services';

/** W05 target form as a page: 1 info → 2 scope (allowed / excluded paths, notes) → 3 authorization, with a status preview on the right. */
@Component({
  selector: 'app-target-form-page',
  imports: [ReactiveFormsModule, TranslocoPipe, DatePipe, PageState, DialogComponent],
  template: `
    <app-page-state [loading]="loading()" [error]="loadError()" (retry)="load()">
      <div class="flex flex-col gap-5">
        <div>
          <h1 class="page-title">{{ (target() ? 'targets.edit' : 'targets.new') | transloco }}</h1>
          <p class="mt-1 text-sm text-ink-muted">{{ 'targets.pageSub' | transloco: { project: project()?.name ?? '' } }}</p>
        </div>

        <form [formGroup]="formAddEdit" (ngSubmit)="save()" class="flex flex-wrap gap-5 items-start" novalidate>
          <div class="flex-[3_1_520px] min-w-0 flex flex-col gap-4">
            @if (error()) {
              <div role="alert" class="px-4 py-3 rounded-xl bg-danger-bg text-danger text-sm">{{ error()! | transloco }}</div>
            }
            <section class="glass p-5 flex flex-col gap-4" aria-labelledby="t-sec1">
              <h2 id="t-sec1" class="sec-title"><span class="step-no">1</span>{{ 'targets.sectionInfo' | transloco }}</h2>
              <div class="flex flex-wrap gap-3">
                <div class="flex-[3_1_280px] flex flex-col gap-1.5">
                  <label class="text-sm font-semibold" for="t-url">{{ 'targets.baseUrl' | transloco }} *</label>
                  <span class="flex items-center gap-2 h-11 px-3 rounded-[10px] border bg-white focus-within:border-focus"
                    [class]="bad('baseUrl') ? 'border-danger' : 'border-line'">
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" class="shrink-0 text-ink-muted"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18" /></svg>
                    <input id="t-url" class="flex-1 min-w-0 bg-transparent font-mono text-sm outline-none" formControlName="baseUrl" placeholder="https://shop-staging.lab.local"
                      [attr.aria-describedby]="bad('baseUrl') ? 't-url-err' : null" [attr.aria-invalid]="bad('baseUrl')" (blur)="suggestName()" />
                  </span>
                  @if (bad('baseUrl')) { <p id="t-url-err" class="text-[13px] text-danger">{{ 'validation.url' | transloco }}</p> }
                </div>
                <div class="flex-[1_1_160px] flex flex-col gap-1.5">
                  <label class="text-sm font-semibold" for="t-env">{{ 'targets.environment' | transloco }} *</label>
                  <select id="t-env" class="input h-11 rounded-[10px]" formControlName="environment">
                    @for (e of environments; track e) { <option [value]="e">{{ 'environment.' + e | transloco }}</option> }
                  </select>
                </div>
                <div class="basis-full flex flex-col gap-1.5">
                  <label class="text-sm font-semibold" for="t-name">{{ 'targets.name' | transloco }} *</label>
                  <input id="t-name" class="input h-11 rounded-[10px]" formControlName="name" [attr.aria-invalid]="bad('name')" />
                  @if (bad('name')) { <p class="field-error">{{ 'validation.required' | transloco }}</p> }
                </div>
              </div>
            </section>

            <section class="glass p-5 flex flex-col gap-3.5" aria-labelledby="t-sec2">
              <h2 id="t-sec2" class="sec-title"><span class="step-no">2</span>{{ 'targets.sectionScope' | transloco }}</h2>
              @for (kind of pathKinds; track kind) {
                <fieldset class="flex flex-col gap-2">
                  <legend class="mb-2 text-sm font-semibold">{{ 'targets.' + kind | transloco }}@if (kind === 'allowedPaths') { * }</legend>
                  <div class="flex flex-wrap gap-2">
                    @for (path of formAddEdit.controls[kind].value; track path) {
                      <span class="chip" [class.chip-ex]="kind === 'excludedPaths'">{{ path }}
                        <button type="button" class="chip-x" [attr.aria-label]="'targets.removePath' | transloco: { path }" (click)="removePath(kind, path)">×</button></span>
                    }
                    <input #pathInput [id]="'t-' + kind" class="path-input" [attr.aria-label]="'targets.' + kind | transloco" [placeholder]="'targets.addPathPh' | transloco"
                      [attr.aria-invalid]="pathError() === kind" (keydown.enter)="$event.preventDefault(); addPath(kind, pathInput)" (blur)="addPath(kind, pathInput)" />
                  </div>
                  @if (pathError() === kind) { <p class="text-[13px] text-danger">{{ 'targets.pathError' | transloco }}</p> }
                  @if (kind === 'excludedPaths') { <p class="text-xs text-ink-muted">{{ 'targets.excludedHint' | transloco }}</p> }
                </fieldset>
              }
              <div class="flex flex-col gap-1.5">
                <label class="text-sm font-semibold" for="t-notes">{{ 'targets.notes' | transloco }}</label>
                <textarea id="t-notes" rows="2" maxlength="2000" class="input min-h-16 py-2.5 rounded-[10px]" formControlName="notes"></textarea>
              </div>
            </section>

            <section class="rounded-xl border p-5 flex flex-col gap-3" aria-labelledby="t-sec3"
              [class]="authorized() ? 'border-ok/30 bg-ok-bg/60' : 'border-sev-medium-bar/50 bg-warn-bg/50'">
              <h2 id="t-sec3" class="sec-title"><span class="step-no">3</span>{{ 'targets.sectionAuth' | transloco }}</h2>
              <label class="flex items-start gap-3 text-sm leading-[21px] cursor-pointer">
                <input type="checkbox" class="size-5 shrink-0 accent-ink cursor-pointer" formControlName="isAuthorized" />
                <span>{{ 'targets.isAuthorizedLong' | transloco }}</span>
              </label>
              @if (authorized() && target()?.authorizedByName && !scopeReset()) {
                <span class="inline-flex items-center gap-2 text-xs text-ink-muted">
                  <span aria-hidden="true" class="grid place-items-center size-[22px] rounded-full bg-sev-high-bg text-sev-high-ink text-[10px] font-bold">{{ initials(target()!.authorizedByName!) }}</span>
                  {{ 'targets.recordedBy' | transloco: { name: target()!.authorizedByName, date: (target()!.authorizedAt | date: 'dd/MM/yyyy HH:mm') } }}</span>
              }
              @if (scopeReset()) { <p role="status" class="text-[13px] font-semibold text-warn">{{ 'targets.scopeResetNote' | transloco }}</p> }
              @else if (!authorized()) { <p class="text-[13px] font-semibold text-warn">{{ 'targets.unconfirmedWarn' | transloco }}</p> }
            </section>

            @if (confirmDiscard()) {
              <div role="alert" class="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-xl bg-warn-bg text-warn text-sm">
                <span>{{ 'common.discardChanges' | transloco }}</span>
                <span class="flex gap-2">
                  <button type="button" class="btn h-8" (click)="confirmDiscard.set(false)">{{ 'common.keepEditing' | transloco }}</button>
                  <button type="button" class="btn btn-danger h-8" (click)="back()">{{ 'common.discard' | transloco }}</button>
                </span>
              </div>
            }
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="flex gap-1">
                @if (target(); as t) {
                  <button type="button" class="min-h-[42px] px-3.5 rounded-[10px] text-sm cursor-pointer hover:bg-ink/[.04]" [class]="t.isEnabled ? 'text-danger' : 'text-ok'" (click)="toggleEnabled()">
                    {{ (t.isEnabled ? 'targets.disableTarget' : 'targets.enableTarget') | transloco }}</button>
                  <button type="button" class="min-h-[42px] px-3.5 rounded-[10px] text-sm text-ink-muted cursor-pointer hover:text-danger hover:bg-ink/[.04]" (click)="deleteOpen.set(true)">{{ 'common.delete' | transloco }}</button>
                }
              </span>
              <span class="flex gap-2">
                <button type="button" class="btn h-[42px] px-4 rounded-[10px] bg-white" (click)="cancel()">{{ 'common.cancel' | transloco }}</button>
                <button type="submit" class="btn btn-primary h-[42px] px-[18px] rounded-[10px] font-semibold" [disabled]="saving()">{{ 'targets.save' | transloco }}</button>
              </span>
            </div>
          </div>

          <aside class="flex-[1_1_260px] min-w-0 flex flex-col gap-4">
            <section class="glass p-[18px] flex flex-col gap-3 text-sm leading-[21px]">
              <h2 class="text-[13px] font-semibold text-ink-muted">{{ 'targets.afterSave' | transloco }}</h2>
              <span class="self-start inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[13px] font-semibold"
                [class]="authorized() ? 'bg-ok-bg text-ok' : 'bg-warn-bg text-warn'">
                <span aria-hidden="true" class="size-[7px] rounded-full bg-current"></span>
                {{ (authorized() ? 'targets.scopeConfirmed' : 'targets.notAuthorized') | transloco }}</span>
              <p class="text-ink-muted">{{ (authorized() ? 'targets.afterSaveOk' : 'targets.afterSaveWarn') | transloco }}</p>
            </section>
            <section class="rounded-xl bg-ink/[.04] p-[18px] flex flex-col gap-2.5 text-[13px] leading-5 text-ink-muted">
              <h2 class="flex items-center gap-2 text-sm font-semibold text-ink">
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" /></svg>
                {{ 'targets.safetyTitle' | transloco }}</h2>
              <p>{{ 'targets.safety1' | transloco }}</p>
              <p>{{ 'targets.safety2' | transloco }}</p>
              <p>{{ 'targets.safety3' | transloco }}</p>
            </section>
          </aside>
        </form>
      </div>

      <app-dialog [open]="deleteOpen()" [heading]="'targets.deleteTitle' | transloco" (closed)="deleteOpen.set(false)">
        <p class="text-sm">{{ 'targets.deleteBody' | transloco: { name: target()?.name } }}</p>
        <div class="flex justify-end gap-2">
          <button type="button" class="btn" (click)="deleteOpen.set(false)">{{ 'common.cancel' | transloco }}</button>
          <button type="button" class="btn btn-danger" (click)="remove()">{{ 'common.delete' | transloco }}</button>
        </div>
      </app-dialog>
    </app-page-state>
  `,
  styles: `
    .step-no { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 13px; background: rgb(20 20 22 / 0.1); font-size: 13px; font-weight: 400; }
    .sec-title { display: flex; align-items: center; gap: 10px; font-size: 16px; font-weight: 600; }
    .chip { display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 6px 0 12px; border-radius: 8px; background: rgb(20 20 22 / 0.06); font-family: var(--font-mono); font-size: 13px; }
    .chip-ex { background: rgb(20 20 22 / 0.035); color: var(--color-ink-muted); }
    .chip-x { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 6px; font-size: 15px; cursor: pointer; }
    .chip-x:hover { background: rgb(20 20 22 / 0.08); }
    .path-input { flex: 1 1 180px; min-width: 0; height: 34px; padding: 0 10px; border: 1px dashed var(--color-line); border-radius: 8px; background: transparent; font-family: var(--font-mono); font-size: 13px; }
    .path-input[aria-invalid='true'] { border-color: var(--color-danger); }
  `,
})
export class TargetFormPage implements OnInit {
  private readonly api = inject(TargetsApi);
  private readonly projectsApi = inject(ProjectsApi);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  /** Route params: projects/:id/targets/new and projects/:id/targets/:targetId/edit. */
  readonly id = input.required<string>();
  readonly targetId = input<string>();

  protected readonly environments: TargetEnvironment[] = ['Lab', 'Development', 'Staging', 'Production'];
  protected readonly pathKinds = ['allowedPaths', 'excludedPaths'] as const;
  protected readonly pathError = signal<PathKind | null>(null);
  protected readonly project = signal<Project | null>(null);
  protected readonly target = signal<Target | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly confirmDiscard = signal(false);
  protected readonly scopeReset = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly formAddEdit = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(200)]],
    baseUrl: ['', [Validators.required, Validators.maxLength(2048), Validators.pattern(/^https?:\/\/[^\s]+$/i)]],
    environment: ['Lab' as TargetEnvironment],
    scopeMode: ['SameHostPathPrefix' as ScopeMode],
    isEnabled: [true],
    isAuthorized: [false],
    allowedPaths: [['/']],
    excludedPaths: [[] as string[]],
    notes: [''],
  });
  protected readonly authorized = signal(false);

  ngOnInit(): void {
    this.formAddEdit.controls.isAuthorized.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((v) => this.authorized.set(v));
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.projectsApi.getById(this.id()).subscribe({
      next: (res) => {
        this.project.set(res.data);
        const tid = this.targetId();
        if (!tid) return this.loading.set(false);
        this.api.getById(tid).subscribe({
          next: (r) => {
            if (r.data) this.edit(r.data);
            this.loading.set(false);
          },
          error: (err) => { this.loadError.set(apiErrorMessage(err)); this.loading.set(false); },
        });
      },
      error: (err) => { this.loadError.set(apiErrorMessage(err)); this.loading.set(false); },
    });
  }

  private edit(t: Target): void {
    this.target.set(t);
    this.formAddEdit.patchValue({ ...t, notes: t.notes ?? '' });
    this.authorized.set(t.isAuthorized);
    // A11: changing the scope of a confirmed target drops the confirmation; the user must tick it again.
    const c = this.formAddEdit.controls;
    const same = (a: string[], b: string[]) => a.join('\n') === b.join('\n');
    merge(c.baseUrl.valueChanges, c.allowedPaths.valueChanges, c.excludedPaths.valueChanges).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (t.isAuthorized && c.isAuthorized.value
        && (c.baseUrl.value !== t.baseUrl || !same(c.allowedPaths.value, t.allowedPaths) || !same(c.excludedPaths.value, t.excludedPaths))) {
        c.isAuthorized.setValue(false);
        this.scopeReset.set(true);
      }
    });
  }

  protected bad(name: 'name' | 'baseUrl'): boolean {
    const c = this.formAddEdit.controls[name];
    return c.touched && c.invalid;
  }

  /** Same rule as the server's PathScope.Normalize: on-host path, no query/fragment/spaces, * only at the end. */
  protected addPath(kind: PathKind, input: HTMLInputElement): void {
    const path = input.value.trim();
    if (!path) return this.pathError.set(null);
    if (!/^\/[^\s?#*]*\*?$/.test(path) || path.includes('://')) return this.pathError.set(kind);
    const c = this.formAddEdit.controls[kind];
    if (!c.value.includes(path)) c.setValue([...c.value, path]);
    c.markAsDirty();
    input.value = '';
    this.pathError.set(null);
  }

  protected removePath(kind: PathKind, path: string): void {
    const c = this.formAddEdit.controls[kind];
    c.setValue(c.value.filter((p) => p !== path));
    c.markAsDirty();
  }

  /** Name is required by the API but not in the design: default it to the host. */
  protected suggestName(): void {
    const c = this.formAddEdit.controls;
    if (c.name.value || c.baseUrl.invalid) return;
    try { c.name.setValue(new URL(c.baseUrl.value).host); } catch { /* invalid URL: the field shows its own error */ }
  }

  protected initials(name: string): string {
    return name.split(/\s+/).filter(Boolean).slice(-2).map((w) => w[0]).join('').toUpperCase();
  }

  protected back(): void {
    this.router.navigate(['/projects', this.id()]);
  }

  protected cancel(): void {
    if (this.formAddEdit.dirty) this.confirmDiscard.set(true);
    else this.back();
  }

  protected toggleEnabled(): void {
    this.formAddEdit.controls.isEnabled.setValue(!this.target()!.isEnabled);
    this.save();
  }

  protected save(): void {
    if (this.pathError()) return; // a rejected path is still in its input: fix or clear it first
    if (this.formAddEdit.invalid) {
      this.formAddEdit.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    const body = { ...this.formAddEdit.getRawValue(), projectId: this.id() };
    const t = this.target();
    (t ? this.api.update({ ...body, id: t.id }) : this.api.create(body)).subscribe({
      next: () => {
        this.saving.set(false);
        this.formAddEdit.markAsPristine();
        this.back();
      },
      error: (err) => {
        this.error.set(apiErrorMessage(err));
        this.saving.set(false);
      },
    });
  }

  protected remove(): void {
    this.deleteOpen.set(false);
    this.api.delete(this.target()!.id).subscribe({ next: () => this.back(), error: (err) => this.error.set(apiErrorMessage(err)) });
  }
}
