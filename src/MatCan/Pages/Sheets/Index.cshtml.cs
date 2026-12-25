using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Services;
using MatCan.UiKit;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Pages.Sheets;

/// <summary>The sheet layouts (Druckbögen): how many labels of which size sit on a sheet of paper.</summary>
public sealed class IndexModel(Biz biz) : PageModelBase
{
    public ToolbarModel Toolbar { get; private set; } = null!;

    public PagerModel Pager { get; private set; } = null!;

    public TableModel Table { get; private set; } = null!;

    public async Task OnGetAsync()
    {
        Head("Druckbögen", "Wie die Etiketten auf dem Papier sitzen.", ("Serien", "/DataLists"), ("Druckbögen", null));

        var spec = new ListSpec<SheetLayout>
        {
            Id = "sheets",
            Action = "/Sheets",
            Label = "Druckbögen",
            Noun = "Druckbögen",
            SearchPlaceholder = "Druckbögen suchen",
            Search = (q, text) => q.Where(s => EF.Functions.ILike(s.Name, Like.Contains(text))),
            Filters = [new FilterSpec<SheetLayout>("herkunft", "Herkunft", [new("mitgeliefert", "Mitgeliefert"), new("eigene", "Eigene")], (q, v) => v == "eigene" ? q.Where(s => !s.IsBuiltIn) : q.Where(s => s.IsBuiltIn)), await AreaFilter.CreateAsync<SheetLayout>(biz, s => s.SpaceId, withShared: false)],
            Sorts = new Dictionary<string, (string, Func<IQueryable<SheetLayout>, bool, IOrderedQueryable<SheetLayout>>)>
            {
                ["name"] = ("Name", (q, d) => d ? q.OrderByDescending(s => s.Name) : q.OrderBy(s => s.Name)),
                ["cells"] = ("Etiketten pro Bogen", (q, d) => d ? q.OrderByDescending(s => s.Columns * s.Rows) : q.OrderBy(s => s.Columns * s.Rows)),
                ["changed"] = ("Zuletzt geändert", (q, d) => d ? q.OrderByDescending(s => s.UpdateDate) : q.OrderBy(s => s.UpdateDate)),
            },
            DefaultSort = "name",
        };

        var result = await ListBuilder.RunAsync(SheetLogic.Query(biz), Request, spec, HttpContext.RequestAborted);
        Toolbar = result.Toolbar;
        Pager = result.Pager;
        var manageable = await RowRights.LibraryAsync<SheetLayout>(biz, result.Items.Select(s => s.Id));
        HideSubWhenEmpty(Toolbar);
        Table = TableModel.Of("sheet-table", "Druckbögen", result.Items,
        [
            (new TableColumn("Druckbogen"), s => Ui.NameWithSub(s.Name, $"/Sheets/Edit/{s.Id}", $"Papier {Mm(s.PaperWidth)} × {Mm(s.PaperHeight)} mm")),
            (new TableColumn("Raster", HideOnPhone: true), s => Ui.Text($"{s.Columns} × {s.Rows} = {s.Columns * s.Rows}")),
            (new TableColumn("Etikett"), s => Ui.Text($"{Mm(s.CellWidth)} × {Mm(s.CellHeight)} mm")),
            (new TableColumn("Schnittmarken", HideOnPhone: true), s => s.CropMarks ? Ui.Pill("ja", "ok") : Ui.Pill("nein", "plain")),
            (new TableColumn("Herkunft"), s => s.IsBuiltIn ? Ui.Pill("mitgeliefert", "plain") : Ui.Pill("eigener", "accent")),
        ],
        s => [RowAction.EditOrView(manageable.Contains(s.Id), $"/Sheets/Edit/{s.Id}")]) with
        {
            List = Toolbar,
            First = new FirstItem("dt:tags", "Noch keine Druckbögen", "Lege fest, wie viele Etiketten auf ein Blatt passen.", "/Sheets/Edit", "Neuer Druckbogen"),
        };
    }

    public static string Mm(double value) => Math.Round(value, 2).ToString("0.##", Fmt.Culture);
}
