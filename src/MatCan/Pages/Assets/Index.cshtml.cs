using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Services;
using MatCan.UiKit;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Pages.Assets;

/// <summary>
/// The pictures, in two tabs: "Meine Bilder" (what the person uploaded and what their teams have, the newest first, as tiles or as a table) and "Mitgeliefert" (what the app ships: one tile per
/// motif, its colours as swatches). The page of an own picture is its form, the page of a built-in one only shows it.
/// </summary>
public sealed class IndexModel(Biz biz) : PageModelBase
{
    /// <summary>Which tab is open: empty for the own pictures, <see cref="AssetTabs.BuiltIn"/>.</summary>
    [BindProperty(SupportsGet = true)]
    public string? Art { get; set; }

    public bool ShowsBuiltIn => Art == AssetTabs.BuiltIn;

    public ToolbarModel Toolbar { get; private set; } = null!;

    public PagerModel Pager { get; private set; } = null!;

    public TableModel Table { get; private set; } = null!;

    public IReadOnlyList<AssetRow> Items { get; private set; } = [];

    public IReadOnlyList<AssetMotif> Motifs { get; private set; } = [];

    /// <summary>The storage of the personal area (images and fonts count); what lies in a team counts against the team.</summary>
    public StorageUsage Usage { get; private set; } = null!;

    /// <summary>Where files that are dropped on the page go: the team whose pictures are shown when the person may put something there, else their own area.</summary>
    public (long Id, string Name) UploadTo { get; private set; }

    private Dictionary<long, string> _teams = [];

    private HashSet<long> _manageable = [];

    public async Task OnGetAsync()
    {
        // the head of this page holds the storage at its right end, so the page draws it
        Head("Bilder", null, ("Bibliothek", null), ("Bilder", null));
        ViewData["OwnHead"] = true;
        Usage = await StorageLogic.UsageAsync(biz, await biz.PersonalSpaceIdAsync());
        var spaces = await SpaceLogic.MySpacesAsync(biz);
        _teams = spaces.Where(s => s.Kind == SpaceKind.Team).ToDictionary(s => s.Id, s => s.Name);
        var area = Request.Query[AreaFilter.Name].ToString();
        var team = ShowsBuiltIn ? null : spaces.FirstOrDefault(s => s.Kind == SpaceKind.Team && area == $"team-{s.Id}" && s.MyRole is { } role && role != SpaceRole.Viewer);
        UploadTo = team is null ? (await biz.PersonalSpaceIdAsync(), SpaceLogic.PersonalName) : (team.Id, "Team " + team.Name);
        if (ShowsBuiltIn)
        {
            await BuiltInAsync();
        }
        else
        {
            await MineAsync();
        }
    }

    private async Task MineAsync()
    {
        // a filter with one choice filters nothing: no "Kategorie" while everything is an upload, no "Bereich" without a team
        var filters = new List<FilterSpec<AssetRow>>();
        var categories = (await AssetLogic.MineCategoriesAsync(biz)).Select(c => new FilterOption(c, c)).ToList();
        if (categories.Count > 1)
        {
            filters.Add(new FilterSpec<AssetRow>("kategorie", "Kategorie", categories, (q, v) => q.Where(a => a.Category == v)));
        }

        if (_teams.Count > 0)
        {
            filters.Add(await AreaFilter.CreateAsync<AssetRow>(biz, a => a.SpaceId, withShared: false));
        }

        var spec = new ListSpec<AssetRow>
        {
            Id = "assets",
            Action = "/Assets",
            Label = "Bilder",
            Noun = "Bilder",
            SearchPlaceholder = "Bilder suchen",
            PageSize = 48,
            Views = [new("gallery", "Kacheln", "grid"), new("list", "Tabelle", "list")],
            Search = (q, text) =>
            {
                var like = Like.Contains(text);
                return q.Where(a => EF.Functions.ILike(a.Name, like) || EF.Functions.ILike(a.Key, like) || EF.Functions.ILike(a.Tags, like));
            },
            Filters = filters,
            Sorts = new Dictionary<string, (string, Func<IQueryable<AssetRow>, bool, IOrderedQueryable<AssetRow>>)>
            {
                ["new"] = ("Hochgeladen", (q, d) => d ? q.OrderByDescending(a => a.CreateDate).ThenByDescending(a => a.Id) : q.OrderBy(a => a.CreateDate).ThenBy(a => a.Id)),
                ["name"] = ("Name", (q, d) => d ? q.OrderByDescending(a => a.Name).ThenByDescending(a => a.Id) : q.OrderBy(a => a.Name).ThenBy(a => a.Id)),
                ["size"] = ("Dateigröße", (q, d) => d ? q.OrderByDescending(a => a.SizeBytes).ThenByDescending(a => a.Id) : q.OrderBy(a => a.SizeBytes).ThenBy(a => a.Id)),
            },
            DefaultSort = "new",
            DefaultDescending = true,
        };

        var result = await ListBuilder.RunAsync(AssetLogic.MineQuery(biz), Request, spec, HttpContext.RequestAborted);
        Toolbar = result.Toolbar;
        Pager = result.Pager;
        Items = result.Items;
        _manageable = await RowRights.ItemsAsync<Asset>(biz, result.Items.Select(a => a.Id), AccessLevel.Manage);
        Table = TableModel.Of("asset-table", "Bilder", result.Items,
        [
            (new TableColumn("Bild"), a => LibraryUi.AssetCell(a, Href(a))),
            (new TableColumn("Kategorie"), a => Ui.Text(a.Category)),
            (new TableColumn("Bereich", HideOnPhone: true), a => Ui.Text(Team(a) ?? SpaceLogic.PersonalName)),
            (new TableColumn("Bildgröße", HideOnPhone: true), a => a.Width is { } w && a.Height is { } h ? Ui.Text($"{w} × {h} px") : Ui.None()),
            (new TableColumn("Dateigröße", Numeric: true, HideOnPhone: true), a => Ui.Text(Fmt.FileSize(a.SizeBytes))),
            (new TableColumn("Hochgeladen", HideOnPhone: true), a => Ui.Text(Fmt.Date(a.CreateDate))),
        ],
        a => [_manageable.Contains(a.Id) ? new RowAction("edit", "Bearbeiten", Href(a)) : new RowAction("eye", "Ansehen", Href(a))]) with
        {
            List = Toolbar,
            First = new FirstItem("image", "Noch keine Bilder", "Lade Fotos und Logos hoch oder ziehe sie auf diese Seite.", "/Assets/Upload", "Hochladen", "upload"),
            View = result.Items.Count == 0 ? null : "list",
        };
    }

    private async Task BuiltInAsync()
    {
        var motifs = await AssetMotifs.AllAsync(biz);
        var groups = motifs.Select(m => m.Group).Distinct().OrderBy(AssetMotifs.Rank).Select(g => new FilterOption(g, g)).ToList();
        var text = ListQuery.Text(Request, "q") ?? "";
        var spec = new ListSpec<AssetMotif>
        {
            Id = "assets-builtin",
            Action = "/Assets",
            Label = "Mitgelieferte Bilder",
            Noun = "Motive",
            SearchPlaceholder = "Motive suchen",
            PageSize = 48,
            Search = (q, words) => q.Where(m => m.Matches(words)),
            Filters = [new FilterSpec<AssetMotif>("kategorie", "Kategorie", groups, (q, v) => q.Where(m => m.Group == v))],
            Sorts = new Dictionary<string, (string, Func<IQueryable<AssetMotif>, bool, IOrderedQueryable<AssetMotif>>)>
            {
                ["group"] = ("Kategorie", (q, d) => d ? q.OrderByDescending(m => AssetMotifs.Rank(m.Group)) : q.OrderBy(m => AssetMotifs.Rank(m.Group))),
                ["name"] = ("Name", (q, d) => d ? q.OrderByDescending(m => m.Name, StringComparer.Create(Fmt.Culture, true)) : q.OrderBy(m => m.Name, StringComparer.Create(Fmt.Culture, true))),
            },
            DefaultSort = "group",
            Keep = new Dictionary<string, string?> { ["art"] = AssetTabs.BuiltIn },
        };

        var result = ListBuilder.Run(motifs, Request, spec);
        Toolbar = result.Toolbar;
        Pager = result.Pager;
        Motifs = text.Length == 0 ? result.Items : [.. result.Items.Select(m => m.FirstFor(text))];
        Table = new TableModel { Id = "motif-table", Caption = "Mitgelieferte Bilder", Columns = [], Rows = [], List = Toolbar };
    }

    /// <summary>The page of an own picture: the form for the person who may change it, else the view.</summary>
    public string Href(AssetRow asset) => _manageable.Contains(asset.Id) ? $"/Assets/Edit/{asset.Id}" : $"/Assets/{asset.Id}";

    private string? Team(AssetRow asset) => asset.SpaceId is { } space && _teams.TryGetValue(space, out var name) ? "Team " + name : null;

    /// <summary>The quiet line of a tile: the team it belongs to, the category when it says something (every upload is "Uploads" first) and the size of the picture.</summary>
    public string Meta(AssetRow asset)
        => string.Join(" · ", new[] { Team(asset), asset.Category == AssetLogic.UploadsCategory ? null : asset.Category, asset.Width is { } w && asset.Height is { } h ? $"{w} × {h} px" : asset.Extension.ToUpperInvariant() }.Where(t => t is not null));
}
