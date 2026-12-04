using WebSec.Infrastructure.Scanning;
using WebSec.Infrastructure.Scanning.Abstractions;
using WebSec.Infrastructure.Scanning.Engine;
using WebSec.Shared.Enums;

namespace WebSec.UnitTests;

public class PathScopeTests
{
    [Theory]
    [InlineData("/api/public/users", true)]
    [InlineData("/api/publicx", false)]   // wildcard rule is "/api/public/" + anything
    [InlineData("/admin", false)]          // excluded
    [InlineData("/admin/users", false)]    // excluded subtree
    [InlineData("/administrator", false)]  // not allowed: only "/api/public/*" and "/shop" are
    [InlineData("/shop", true)]
    [InlineData("/shop/cart", true)]
    [InlineData("/shopping", false)]       // "/shop" is a path segment, not a string prefix
    public void IsAllowed_prefix_wildcard_and_excluded_wins(string path, bool expected) =>
        Assert.Equal(expected, PathScope.IsAllowed(path, ["/api/public/*", "/shop", "/admin"], ["/admin"]));

    [Fact]
    public void Root_allows_everything_but_excluded()
    {
        Assert.True(PathScope.IsAllowed("/anything", ["/"], ["/logout"]));
        Assert.False(PathScope.IsAllowed("/logout", ["/"], ["/logout"]));
    }

    [Theory]
    [InlineData("api")]
    [InlineData("https://evil.test/")]
    [InlineData("/a b")]
    [InlineData("/x?y=1")]
    [InlineData("/a/*/b")]
    public void Normalize_rejects_paths_off_the_host_or_malformed(string bad) =>
        Assert.NotNull(PathScope.Normalize(["/", bad], out _));

    [Fact]
    public void Normalize_trims_and_dedupes()
    {
        Assert.Null(PathScope.Normalize([" /a ", "/a", "", "/b/*"], out var paths));
        Assert.Equal(["/a", "/b/*"], paths);
    }

    private sealed class Collect : IScanProgressReporter
    {
        public List<DiscoveredUrl> Urls { get; } = [];
        public List<DetectedFinding> Findings { get; } = [];
        public Task ReportProgressAsync(int percent, CancellationToken ct) => Task.CompletedTask;
        public Task ReportUrlsAsync(IReadOnlyList<DiscoveredUrl> urls, CancellationToken ct) { Urls.AddRange(urls); return Task.CompletedTask; }
        public Task ReportFindingsAsync(IReadOnlyList<DetectedFinding> f, CancellationToken ct) { Findings.AddRange(f); return Task.CompletedTask; }
    }

    [Fact]
    public async Task MockEngine_never_reports_excluded_urls_and_flags_out_of_scope()
    {
        var r = new Collect();
        await new MockScanEngine(TimeSpan.Zero).RunAsync(new ScanRequest(Guid.NewGuid(), Guid.NewGuid(), new Uri("http://lab.test/"),
            ScopeMode.SameHostPathPrefix, ScanType.Mock, ["/", "/search"], ["/login"]), r, default);

        Assert.DoesNotContain(r.Urls, u => u.Url.Contains("/login"));
        Assert.All(r.Urls, u => Assert.True(u.IsInScope));
        Assert.NotEmpty(r.Findings);

        var narrow = new Collect();
        await new MockScanEngine(TimeSpan.Zero).RunAsync(new ScanRequest(Guid.NewGuid(), Guid.NewGuid(), new Uri("http://lab.test/"),
            ScopeMode.SameHostPathPrefix, ScanType.Mock, ["/search"], []), narrow, default);
        Assert.Contains(narrow.Urls, u => u.Url == "http://lab.test/" && !u.IsInScope);
        Assert.Empty(narrow.Findings); // sample findings sit on "/", which is out of scope here
    }
}
