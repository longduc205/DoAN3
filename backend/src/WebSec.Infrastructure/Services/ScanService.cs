using Microsoft.EntityFrameworkCore;
using WebSec.Infrastructure.Data;
using WebSec.Infrastructure.Interfaces;
using WebSec.Infrastructure.Security;
using WebSec.Infrastructure.Mapping;
using WebSec.Infrastructure.Scanning;
using WebSec.Infrastructure.Scanning.Abstractions;
using WebSec.Shared.DTOs;
using WebSec.Shared.Entities;
using WebSec.Shared.Enums;
using WebSec.Shared.Errors;
using WebSec.Shared.Models;
using WebSec.Shared.Params;
using WebSec.Shared.Responses;

namespace WebSec.Infrastructure.Services;

public class ScanService(AppDbContext db, ICurrentUser currentUser, ITargetScopeValidator scopeValidator, IAuditLogger? audit = null) : IScanService
{
    public async Task<PagedResult<ScanModel>> GetAllAsync(ScanSearchParam param, CancellationToken ct)
    {
        param.Normalize();
        var query = AccessibleScans();
        if (param.ProjectId is { } projectId) query = query.Where(s => s.ProjectId == projectId);
        if (param.TargetId is { } targetId) query = query.Where(s => s.TargetId == targetId);
        if (param.Status is { } status) query = query.Where(s => s.Status == status);
        if (param.IsActive is { } active)
        {
            var activeStatuses = ScanStateMachine.ActiveStatuses;
            query = query.Where(s => activeStatuses.Contains(s.Status) == active);
        }
        query = param.SortDirection == SortDirection.Asc ? query.OrderBy(s => s.CreatedAt) : query.OrderByDescending(s => s.CreatedAt);
        var page = await query.ToPagedAsync(param, AppMapper.ToModel, ct);
        if (page.Items.Count == 0) return page;

        // One query each for the page (no N+1).
        var projectIds = page.Items.Select(s => s.ProjectId).Distinct().ToList();
        var projectNames = await db.Projects.IgnoreQueryFilters().Where(p => projectIds.Contains(p.Id)).ToDictionaryAsync(p => p.Id, p => p.Name, ct);
        var scanIds = page.Items.Select(s => s.Id).ToList();
        var newCounts = await db.ScanFindings.Where(f => scanIds.Contains(f.ScanId))
            .Join(db.Vulnerabilities.IgnoreQueryFilters(), f => f.VulnerabilityId, v => (Guid?)v.Id, (f, v) => new { f.ScanId, IsNew = v.FirstDetectedAt == f.DetectedAt })
            .Where(x => x.IsNew)
            .GroupBy(x => x.ScanId)
            .Select(g => new { ScanId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.ScanId, x => x.Count, ct);
        foreach (var scan in page.Items)
        {
            scan.ProjectName = projectNames.GetValueOrDefault(scan.ProjectId, string.Empty);
            scan.NewFindingCount = newCounts.GetValueOrDefault(scan.Id);
        }
        return page;
    }

    public async Task<ScanModel> GetByIdAsync(Guid id, CancellationToken ct) => (await FindAsync(id, ct)).ToModel();

    public async Task<ScanModel> CreateAsync(CreateScanRequest request, CancellationToken ct)
    {
        var projectIds = db.AccessibleProjects(currentUser).Select(p => p.Id);
        var target = await db.Targets.FirstOrDefaultAsync(t => t.Id == request.TargetId && projectIds.Contains(t.ProjectId), ct)
            ?? throw AppException.NotFound("target");

        // Scope is checked BEFORE anything is queued.
        var scopeError = await scopeValidator.ValidateAsync(target, ct);
        if (scopeError is not null)
        {
            audit?.Add("SCAN_REJECTED", "Target", target.Id, $"Scan rejected for {target.BaseUrl}: {scopeError}", result: AuditResult.Blocked);
            if (audit is not null) await db.SaveChangesAsync(ct);
            throw AppException.ScopeRejected(scopeError);
        }

        var now = DateTimeOffset.UtcNow;
        var scan = new Scan
        {
            Id = Guid.NewGuid(),
            ProjectId = target.ProjectId,
            TargetId = target.Id,
            Target = target,
            RequestedBy = currentUser.UserId ?? throw AppException.Forbidden(),
            ScanType = request.ScanType,
            Status = ScanStatus.Queued, // Pending -> Queued happens atomically with job creation below.
            CreatedAt = now,
        };
        // Scan + job are saved in one SaveChanges call = one transaction; no orphan scans.
        db.Scans.Add(scan);
        db.ScanJobs.Add(new ScanJob { Id = Guid.NewGuid(), ScanId = scan.Id, Status = ScanJobStatus.Queued, AvailableAt = now, CreatedAt = now });
        audit?.Add("SCAN_STARTED", "Scan", scan.Id, $"Scan queued for {target.BaseUrl}");
        await db.SaveChangesAsync(ct);
        return scan.ToModel();
    }

    public async Task<ScanProgressModel> GetProgressAsync(Guid id, CancellationToken ct)
    {
        var s = await FindAsync(id, ct);
        return new ScanProgressModel
        {
            Id = s.Id, Status = s.Status, ProgressPercent = s.ProgressPercent, TotalUrls = s.TotalUrls,
            TotalRequests = s.TotalRequests, TotalFindings = s.TotalFindings, IsTerminal = ScanStateMachine.IsTerminal(s.Status),
        };
    }

    public async Task<ScanModel> CancelAsync(Guid id, CancellationToken ct)
    {
        var scan = await FindAsync(id, ct);
        // Queued: nothing is running yet, cancel immediately. Running: ask the worker to stop cooperatively.
        var next = scan.Status == ScanStatus.Running ? ScanStatus.Cancelling : ScanStatus.Cancelled;
        if (!ScanStateMachine.CanTransition(scan.Status, next))
            throw AppException.Conflict($"A scan in status {scan.Status} cannot be cancelled.");
        scan.Status = next;
        if (next == ScanStatus.Cancelled) scan.CompletedAt = DateTimeOffset.UtcNow;
        audit?.Add("SCAN_CANCELLED", "Scan", scan.Id, $"Scan cancelled ({scan.Target.BaseUrl})");
        await db.SaveChangesAsync(ct);
        return scan.ToModel();
    }

    public async Task<PagedResult<ScanFindingModel>> GetFindingsAsync(FindingSearchParam param, CancellationToken ct)
    {
        param.Normalize();
        await FindAsync(param.ScanId, ct); // access check
        var query = db.ScanFindings.Where(f => f.ScanId == param.ScanId);
        if (param.Severity is { } sev) query = query.Where(f => f.Severity == sev);
        // Severity is stored as text, so rank it explicitly instead of sorting alphabetically.
        var page = await query
            .OrderByDescending(f => f.Severity == Severity.Critical ? 4 : f.Severity == Severity.High ? 3
                : f.Severity == Severity.Medium ? 2 : f.Severity == Severity.Low ? 1 : 0)
            .ThenBy(f => f.Title)
            .ToPagedAsync(param, AppMapper.ToModel, ct);

        // W07 tags in one query for the page: New = first ever sighting, Reappeared = flagged after Resolved, else Known.
        var vulnIds = page.Items.Where(f => f.VulnerabilityId != null).Select(f => f.VulnerabilityId!.Value).Distinct().ToList();
        var vulns = await db.Vulnerabilities.IgnoreQueryFilters().Where(v => vulnIds.Contains(v.Id))
            .Select(v => new { v.Id, v.Status, v.FirstDetectedAt, v.IsReappeared }).ToDictionaryAsync(v => v.Id, ct);
        foreach (var f in page.Items)
        {
            if (f.VulnerabilityId is not { } id || !vulns.TryGetValue(id, out var v)) continue;
            f.VulnerabilityStatus = v.Status;
            f.OccurrenceTag = v.FirstDetectedAt == f.DetectedAt ? OccurrenceTag.New : v.IsReappeared ? OccurrenceTag.Reappeared : OccurrenceTag.Known;
        }
        return page;
    }

    private IQueryable<Scan> AccessibleScans()
    {
        var projectIds = db.AccessibleProjects(currentUser).Select(p => p.Id);
        return db.Scans.Include(s => s.Target).Where(s => projectIds.Contains(s.ProjectId));
    }

    private async Task<Scan> FindAsync(Guid id, CancellationToken ct) =>
        await AccessibleScans().FirstOrDefaultAsync(s => s.Id == id, ct) ?? throw AppException.NotFound("scan");
}
