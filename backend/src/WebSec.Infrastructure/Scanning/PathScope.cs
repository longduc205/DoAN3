namespace WebSec.Infrastructure.Scanning;

/// <summary>Allowed / excluded path prefixes of a target. A trailing * means "this prefix"; excluded always wins.</summary>
public static class PathScope
{
    public const int MaxPaths = 20;
    public const int MaxLength = 512;

    /// <summary>Trims and de-duplicates; returns a client-safe error for the first bad path, else null.</summary>
    public static string? Normalize(IEnumerable<string>? paths, out List<string> normalized)
    {
        normalized = (paths ?? []).Select(p => p.Trim()).Where(p => p.Length > 0).Distinct(StringComparer.Ordinal).ToList();
        if (normalized.Count > MaxPaths) return $"At most {MaxPaths} paths are allowed.";
        foreach (var p in normalized)
        {
            if (p.Length > MaxLength) return $"Path is longer than {MaxLength} characters: {p[..40]}…";
            if (!p.StartsWith('/') || p.Contains("://") || p.Any(char.IsWhiteSpace) || p.IndexOfAny(['?', '#']) >= 0)
                return $"Path must start with / and stay on the target host (no query, fragment or spaces): {p}";
            if (p.IndexOf('*') is var star && star >= 0 && star != p.Length - 1)
                return $"* is only allowed at the end of a path: {p}";
        }
        return null;
    }

    public static bool IsAllowed(string path, IEnumerable<string> allowed, IEnumerable<string> excluded) =>
        !excluded.Any(e => Matches(path, e)) && allowed.Any(a => Matches(path, a));

    private static bool Matches(string path, string rule)
    {
        var prefix = rule.TrimEnd('*');
        if (prefix == "/") return true;
        // "/admin" covers "/admin" and "/admin/..." but not "/administrator"; "/api/*" covers everything under "/api/".
        return rule.EndsWith('*')
            ? path.StartsWith(prefix, StringComparison.Ordinal)
            : path == prefix || path.StartsWith(prefix.TrimEnd('/') + "/", StringComparison.Ordinal);
    }
}
