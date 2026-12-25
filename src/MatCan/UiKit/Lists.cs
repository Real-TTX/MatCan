using System.Web;
using Microsoft.AspNetCore.Html;

namespace MatCan.UiKit;

public sealed record FilterOption(string Value, string Label);

/// <summary>One filter of the filter dialog: a select with an "Alle" option.</summary>
public sealed record FilterField(string Name, string Label, IReadOnlyList<FilterOption> Options, string? Selected);

public sealed record SortOption(string Value, string Label);

/// <summary>One of the views of a list (table, gallery): a button of the view switch at the end of the toolbar.</summary>
public sealed record ViewOption(string Value, string Label, string Icon);

/// <summary>
/// Everything the toolbar partial needs. The toolbar sits above every list (search, filter, sort); filter and sort are buttons that open dialogs,
/// the search is a field in the bar. All their fields belong to ONE GET form, so every dialog sends the complete state.
/// Several toolbars can share a page: every id and form is derived from <see cref="Id"/>.
/// </summary>
public sealed class ToolbarModel
{
    public required string Id { get; init; }

    public required string Action { get; init; }

    /// <summary>Names the list for screen readers ("Rechnungen").</summary>
    public string Label { get; init; } = "Liste";

    public string? Search { get; init; }

    public string SearchPlaceholder { get; init; } = "Suchen";

    public IReadOnlyList<FilterField> Filters { get; init; } = [];

    public IReadOnlyList<SortOption> SortOptions { get; init; } = [];

    public string? Sort { get; init; }

    public bool Descending { get; init; }

    public string DefaultSort { get; init; } = string.Empty;

    /// <summary>The default sort of the list runs from large to small (newest first): then "descending" is no tool in effect.</summary>
    public bool DefaultDescending { get; init; }

    /// <summary>The views the list offers (the first is the default; MatUi remembers the choice per toolbar id). Empty: no switch.</summary>
    public IReadOnlyList<ViewOption> Views { get; init; } = [];

    public int Total { get; init; }

    public int Matching { get; init; }

    public string Noun { get; init; } = "Einträge";

    /// <summary>Query values that are neither search, filter nor sort (the id of a project) and must survive an "Anwenden".</summary>
    public IReadOnlyDictionary<string, string?> Keep { get; init; } = new Dictionary<string, string?>();

    /// <summary>There is nothing in the list at all, whatever is searched: then it shows how the first one is made, and no toolbar over nothing (LIST-11).</summary>
    public bool NothingYet => Total == 0;

    public bool SearchActive => !string.IsNullOrWhiteSpace(Search);

    public int ActiveFilters => Filters.Count(f => !string.IsNullOrEmpty(f.Selected));

    public bool SortActive => !string.IsNullOrEmpty(Sort) && (Sort != DefaultSort || Descending != DefaultDescending);

    public string SortLabel => SortOptions.FirstOrDefault(o => o.Value == (Sort ?? DefaultSort))?.Label ?? string.Empty;

    /// <summary>The address of the list without search, filters and sort; what <see cref="Keep"/> holds (the tab that is open) stays.</summary>
    public string ResetUrl
    {
        get
        {
            var query = Query(Keep.Select(p => (p.Key, p.Value)));
            return query.Length == 0 ? Action : $"{Action}?{query}";
        }
    }

    private static string Query(IEnumerable<(string Key, string? Value)> pairs)
        => string.Join("&", pairs.Where(p => !string.IsNullOrEmpty(p.Value)).Select(p => $"{HttpUtility.UrlEncode(p.Key)}={HttpUtility.UrlEncode(p.Value)}"));

    /// <summary>The address of a page of the list, with every tool in effect.</summary>
    public string UrlWithPage(int page)
    {
        var url = UrlWithout(string.Empty);
        return page <= 1 ? url : url + (url.Contains('?') ? "&" : "?") + "page=" + page;
    }

    /// <summary>The address of the list with every tool in effect except <paramref name="remove"/>.</summary>
    public string UrlWithout(string remove)
    {
        var pairs = new List<(string, string?)>();
        foreach (var (k, v) in Keep)
        {
            pairs.Add((k, v));
        }

        if (remove != "q" && SearchActive)
        {
            pairs.Add(("q", Search));
        }

        foreach (var f in Filters.Where(f => !string.IsNullOrEmpty(f.Selected) && f.Name != remove))
        {
            pairs.Add((f.Name, f.Selected));
        }

        if (remove != "sort" && SortActive)
        {
            pairs.Add(("sort", Sort));
            if (Descending || DefaultDescending)
            {
                pairs.Add(("dir", Descending ? "desc" : "asc"));
            }
        }

        var query = Query(pairs);
        return query.Length == 0 ? Action : $"{Action}?{query}";
    }
}

/// <summary>Pagination. The page number is read from the query string, never a route value.</summary>
public sealed class PagerModel
{
    public required int Page { get; init; }

    public required int PageSize { get; init; }

    public required int Total { get; init; }

    /// <summary>Builds the address of a page; the query of the list (search, filters, sort) is already part of it.</summary>
    public required Func<int, string> Url { get; init; }

    public int Pages => Math.Max(1, (int)Math.Ceiling(Total / (double)PageSize));

    public int From => Total == 0 ? 0 : (Page - 1) * PageSize + 1;

    public int To => Math.Min(Total, Page * PageSize);

    /// <summary>The page numbers to show: first, last and two on each side of the current one; 0 stands for a gap.</summary>
    public IReadOnlyList<int> Window()
    {
        var shown = new SortedSet<int> { 1, Pages };
        for (var p = Page - 2; p <= Page + 2; p++)
        {
            if (p >= 1 && p <= Pages)
            {
                shown.Add(p);
            }
        }

        var result = new List<int>();
        var last = 0;
        foreach (var p in shown)
        {
            if (last != 0 && p - last > 1)
            {
                result.Add(0);
            }

            result.Add(p);
            last = p;
        }

        return result;
    }
}

/// <summary>One tab of a group of tabs that are links.</summary>
public sealed record LinkTab(string Key, string Title, string Href, string? Icon = null, int? Count = null);

/// <summary>A group of tabs that are links: each one is a page of its own, the address says which is open.</summary>
public sealed record LinkTabsModel(string Label, IReadOnlyList<LinkTab> Tabs, string Selected);

/// <summary>A tool of a row: an icon button at the end of it (open, edit).</summary>
public sealed record RowAction(string Icon, string Label, string Href)
{
    /// <summary>The tool that opens a row: a pencil only for the person who may change it, else an eye.</summary>
    public static RowAction EditOrView(bool canEdit, string href) => canEdit ? new("edit", "Bearbeiten", href) : new("eye", "Ansehen", href);
}

public sealed record TableColumn(string Header, bool Numeric = false, bool HideOnPhone = false, bool Mono = false);

public sealed record TableRow(IReadOnlyList<IHtmlContent> Cells, IReadOnlyList<RowAction> Actions);

/// <summary>
/// What a list says while there is nothing in it yet (LIST-11): the icon of the thing, one sentence that says what to do and the button that does it. A list that fills itself (a protocol) has no button.
/// </summary>
public sealed record FirstItem(string Icon, string Title, string Text, string? Href = null, string? Button = null, string ButtonIcon = "plus");

/// <summary>
/// The one table control: header, rows, the empty state, the actions at the end of a row. On a phone the rows become cards (each cell carries its
/// <c>data-label</c>). Several tables can share a page: the id makes the caption and the empty state unique.
/// </summary>
public sealed record TableModel
{
    public required string Id { get; init; }

    public required string Caption { get; init; }

    public required IReadOnlyList<TableColumn> Columns { get; init; }

    public required IReadOnlyList<TableRow> Rows { get; init; }

    /// <summary>The toolbar of the list the table belongs to: it tells "there is nothing yet" (<see cref="First"/>) from "nothing matches" (with the way back to everything).</summary>
    public ToolbarModel? List { get; init; }

    /// <summary>What the list says while there is nothing in it yet.</summary>
    public FirstItem? First { get; init; }

    public bool ShowsFirst => First is not null && List is { NothingYet: true };

    /// <summary>The table is one view of a list that also has a gallery (<c>data-view</c>): shown or hidden by the view switch of the toolbar.</summary>
    public string? View { get; init; }

    public bool HasActions => Rows.Any(r => r.Actions.Count > 0);

    /// <summary>Builds a table from items: one column definition per column, a cell for each.</summary>
    public static TableModel Of<T>(string id, string caption, IEnumerable<T> items, IReadOnlyList<(TableColumn Column, Func<T, IHtmlContent> Cell)> columns, Func<T, IReadOnlyList<RowAction>>? actions = null)
        => new()
        {
            Id = id,
            Caption = caption,
            Columns = [.. columns.Select(c => c.Column)],
            Rows = [.. items.Select(item => new TableRow([.. columns.Select(c => c.Cell(item))], actions?.Invoke(item) ?? []))],
        };
}

/// <summary>Reading the common list parameters from a query string.</summary>
public static class ListQuery
{
    public static int Page(HttpRequest request)
        => int.TryParse(request.Query["page"], out var p) && p > 0 ? p : 1;

    public static string? Text(HttpRequest request, string name)
    {
        var value = request.Query[name].ToString().Trim();
        return value.Length == 0 ? null : value;
    }

    public static bool Descending(HttpRequest request) => string.Equals(request.Query["dir"], "desc", StringComparison.OrdinalIgnoreCase);
}

/// <summary>The breadcrumb a page hands to the layout (below the app name). The last item is the current page.</summary>
public static class Crumbs
{
    public static IReadOnlyList<(string Text, string? Url)> Of(params (string Text, string? Url)[] items) => items;
}

/// <summary>A whole list page: toolbar, table, pager and the actions below the list (the button that creates a new one first).</summary>
public sealed record ListPageModel(ToolbarModel Toolbar, TableModel Table, PagerModel Pager, string? NewHref = null, string NewText = "Neu", string NewIcon = "plus");
