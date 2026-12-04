using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using WebSec.Infrastructure.Data;
using WebSec.Infrastructure.Interfaces;
using WebSec.Infrastructure.Security;
using WebSec.Infrastructure.Mapping;
using WebSec.Infrastructure.Scanning;
using WebSec.Shared.DTOs;
using WebSec.Shared.Entities;
using WebSec.Shared.Enums;
using WebSec.Shared.Errors;
using WebSec.Shared.Models;
using WebSec.Shared.Params;
using WebSec.Shared.Responses;

namespace WebSec.Infrastructure.Services;

public class TargetService(AppDbContext db, ICurrentUser currentUser, IAuditLogger? audit = null) : ITargetService
{
    private static readonly Dictionary<string, Expression<Func<Target, object>>> Sorts = new(StringComparer.OrdinalIgnoreCase)
    {
        ["name"] = t => t.Name,
        ["baseUrl"] = t => t.BaseUrl,
        ["createdDate"] = t => t.CreatedDate,
    };

    public async Task<PagedResult<TargetModel>> GetAllAsync(TargetSearchParam param, CancellationToken ct)
    {
        param.Normalize();
        var query = AccessibleTargets();
        if (param.ProjectId is { } projectId) query = query.Where(t => t.ProjectId == projectId);
        if (param.Keyword is { } kw)
        {
            var pattern = $"%{kw}%";
            query = query.Where(t => EF.Functions.ILike(t.Name, pattern) || EF.Functions.ILike(t.BaseUrl, pattern));
        }
        if (param.IsActive is { } active) query = query.Where(t => t.IsActive == active);
        var page = await query.SortBy(param, Sorts, "createdDate").ToPagedAsync(param, t => t, ct);
        return new PagedResult<TargetModel>(await ToModelsAsync(page.Items, ct), page.Page, page.PageSize, page.TotalItems);
    }

    public async Task<TargetModel> GetByIdAsync(Guid id, CancellationToken ct) => (await ToModelsAsync([await FindAsync(id, ct)], ct))[0];

    public async Task<TargetModel> CreateAsync(CreateTargetRequest request, CancellationToken ct)
    {
        if (!await db.AccessibleProjects(currentUser).AnyAsync(p => p.Id == request.ProjectId, ct))
            throw AppException.NotFound("project");

        var target = new Target { Id = Guid.NewGuid() };
        Apply(request, target);
        db.Targets.Add(target);
        audit?.Add("TARGET_CREATED", "Target", target.Id, $"Created target {target.BaseUrl}", Scope(target));
        if (target.IsAuthorized) Confirm(target);
        await db.SaveChangesAsync(ct);
        return await GetByIdAsync(target.Id, ct);
    }

    public async Task<TargetModel> UpdateAsync(UpdateTargetRequest request, CancellationToken ct)
    {
        var target = await FindAsync(request.Id, ct);
        if (target.ProjectId != request.ProjectId) throw AppException.Validation("A target cannot be moved to another project.");
        var before = Scope(target);
        var wasAuthorized = target.IsAuthorized;
        Apply(request, target);
        var after = Scope(target);
        audit?.Add("TARGET_UPDATED", "Target", target.Id, $"Updated target {target.BaseUrl}", new { before, after });
        // A new or changed scope needs a fresh confirmation record (who/when); unticking clears it.
        if (!target.IsAuthorized) (target.AuthorizedById, target.AuthorizedAt) = (null, null);
        else if (!wasAuthorized || !SameScope(before, after)) Confirm(target);
        await db.SaveChangesAsync(ct);
        return await GetByIdAsync(target.Id, ct);
    }

    public async Task DeleteAsync(Guid id, CancellationToken ct)
    {
        var target = await FindAsync(id, ct);
        // Soft delete + disable; scan history stays in the database.
        target.IsDeleted = true;
        target.IsEnabled = false;
        audit?.Add("TARGET_DELETED", "Target", target.Id, $"Deleted target {target.BaseUrl}");
        await db.SaveChangesAsync(ct);
    }

    private IQueryable<Target> AccessibleTargets()
    {
        var projectIds = db.AccessibleProjects(currentUser).Select(p => p.Id);
        return db.Targets.Where(t => projectIds.Contains(t.ProjectId));
    }

    private async Task<Target> FindAsync(Guid id, CancellationToken ct) =>
        await AccessibleTargets().FirstOrDefaultAsync(t => t.Id == id, ct) ?? throw AppException.NotFound("target");

    private static void Apply(CreateTargetRequest request, Target target)
    {
        request.ApplyTo(target);
        target.BaseUrl = NormalizeUrl(request.BaseUrl);
        target.Notes = string.IsNullOrWhiteSpace(request.Notes) ? null : request.Notes.Trim();
        if (PathScope.Normalize(request.AllowedPaths, out var allowed) is { } e1) throw AppException.Validation(e1);
        if (PathScope.Normalize(request.ExcludedPaths, out var excluded) is { } e2) throw AppException.Validation(e2);
        target.AllowedPaths = allowed.Count == 0 ? ["/"] : allowed;
        target.ExcludedPaths = excluded;
    }

    private void Confirm(Target target)
    {
        (target.AuthorizedById, target.AuthorizedAt) = (currentUser.UserId, DateTimeOffset.UtcNow);
        audit?.Add("SCOPE_CONFIRMED", "Target", target.Id, $"Authorization confirmed for {target.BaseUrl}", Scope(target));
    }

    private static TargetScope Scope(Target t) => new(t.BaseUrl, t.ScopeMode, [.. t.AllowedPaths], [.. t.ExcludedPaths], t.IsEnabled, t.IsAuthorized);

    private static bool SameScope(TargetScope a, TargetScope b) =>
        a.BaseUrl == b.BaseUrl && a.ScopeMode == b.ScopeMode && a.AllowedPaths.SequenceEqual(b.AllowedPaths) && a.ExcludedPaths.SequenceEqual(b.ExcludedPaths);

    private sealed record TargetScope(string BaseUrl, ScopeMode ScopeMode, List<string> AllowedPaths, List<string> ExcludedPaths, bool IsEnabled, bool IsAuthorized);

    private async Task<List<TargetModel>> ToModelsAsync(IReadOnlyList<Target> targets, CancellationToken ct)
    {
        var userIds = targets.Where(t => t.AuthorizedById is not null).Select(t => t.AuthorizedById!.Value).Distinct().ToList();
        var names = userIds.Count == 0 ? [] : await db.Users.IgnoreQueryFilters().Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct);
        return targets.Select(t =>
        {
            var m = t.ToModel();
            m.AuthorizedByName = t.AuthorizedById is { } id ? names.GetValueOrDefault(id) : null;
            return m;
        }).ToList();
    }

    private static string NormalizeUrl(string url)
    {
        var error = TargetScopeValidator.ValidateUrlSyntax(url, out var uri);
        if (error is not null) throw AppException.Validation(error);
        return uri!.GetLeftPart(UriPartial.Path);
    }
}
