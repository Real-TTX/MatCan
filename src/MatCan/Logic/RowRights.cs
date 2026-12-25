using MatCan.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Logic;

/// <summary>
/// Which rows of a list the person may change: one query for the ids of a page. A list shows a pencil only where there is something to change; the other rows open a view (an eye), never a form
/// that is locked.
/// </summary>
public static class RowRights
{
    /// <summary>For what lies in areas and folders and can be shared: images, data lists, series (and designs).</summary>
    public static Task<HashSet<long>> ItemsAsync<T>(Biz biz, IEnumerable<long> ids, AccessLevel min) where T : class
        => IdsAsync(Access.Visible<T>(biz, min), ids);

    /// <summary>For what belongs to an area as a whole: fonts and sheet layouts (what the platform ships an administrator changes).</summary>
    public static Task<HashSet<long>> LibraryAsync<T>(Biz biz, IEnumerable<long> ids) where T : class
        => IdsAsync(Access.VisibleInSpaces<T>(biz, AccessLevel.Manage), ids);

    private static async Task<HashSet<long>> IdsAsync<T>(IQueryable<T> allowed, IEnumerable<long> ids) where T : class
    {
        var wanted = ids.Distinct().ToList();
        return wanted.Count == 0 ? [] : [.. await allowed.Select(x => EF.Property<long>(x, "Id")).Where(id => wanted.Contains(id)).ToListAsync()];
    }
}
