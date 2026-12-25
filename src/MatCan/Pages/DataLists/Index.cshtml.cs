using MatCan.Core.Data;
using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Services;
using MatCan.UiKit;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Pages.DataLists;

/// <summary>The data lists: tables of values that fill the placeholders of a design, one label per row.</summary>
public sealed class IndexModel(Biz biz) : PageModelBase
{
    public ToolbarModel Toolbar { get; private set; } = null!;

    public PagerModel Pager { get; private set; } = null!;

    public TableModel Table { get; private set; } = null!;

    public async Task OnGetAsync()
    {
        Head("Datenlisten", "Die Werte für deine Serien: eine Zeile pro Karte, Schild oder Etikett.", ("Serien", "/DataLists"), ("Datenlisten", null));

        var spec = new ListSpec<DataListRow>
        {
            Id = "datalists",
            Action = "/DataLists",
            Label = "Datenlisten",
            Noun = "Datenlisten",
            SearchPlaceholder = "Datenlisten suchen",
            Search = (q, text) =>
            {
                var like = Like.Contains(text);
                return q.Where(l => EF.Functions.ILike(l.Name, like) || (l.Description != null && EF.Functions.ILike(l.Description, like)));
            },
            Filters = [new FilterSpec<DataListRow>("personen", "Personenbezogene Daten", [new("ja", "Enthält Personendaten"), new("nein", "Ohne Personendaten")], (q, v) => q.Where(l => l.ContainsPersonalData == (v == "ja"))), await AreaFilter.CreateAsync<DataListRow>(biz, l => l.SpaceId)],
            Sorts = new Dictionary<string, (string, Func<IQueryable<DataListRow>, bool, IOrderedQueryable<DataListRow>>)>
            {
                ["name"] = ("Name", (q, d) => d ? q.OrderByDescending(l => l.Name) : q.OrderBy(l => l.Name)),
                ["rows"] = ("Zeilen", (q, d) => d ? q.OrderByDescending(l => l.RowCount) : q.OrderBy(l => l.RowCount)),
                ["changed"] = ("Zuletzt geändert", (q, d) => d ? q.OrderByDescending(l => l.UpdateDate) : q.OrderBy(l => l.UpdateDate)),
            },
            DefaultSort = "name",
        };

        var result = await ListBuilder.RunAsync(DataListLogic.Query(biz), Request, spec, HttpContext.RequestAborted);
        Toolbar = result.Toolbar;
        Pager = result.Pager;
        var editable = await RowRights.ItemsAsync<DataList>(biz, result.Items.Select(l => l.Id), AccessLevel.Edit);
        HideSubWhenEmpty(Toolbar);
        Table = TableModel.Of("datalist-table", "Datenlisten", result.Items,
        [
            (new TableColumn("Datenliste"), l => Ui.NameWithSub(l.Name, $"/DataLists/Edit/{l.Id}", l.Description)),
            (new TableColumn("Zeilen", Numeric: true), l => Ui.Text(Fmt.Integer(l.RowCount))),
            (new TableColumn("Spalten", Numeric: true, HideOnPhone: true), l => Ui.Text(Fmt.Integer(ColumnDefs.Parse(l.ColumnsJson).Count))),
            (new TableColumn("Personendaten", HideOnPhone: true), l => l.ContainsPersonalData ? Ui.Pill("enthält Personendaten", "warn", "user") : Ui.None()),
            (new TableColumn("Geändert", HideOnPhone: true), l => Ui.Text(Fmt.Date(l.UpdateDate))),
        ],
        l => [RowAction.EditOrView(editable.Contains(l.Id), $"/DataLists/Edit/{l.Id}")]) with
        {
            List = Toolbar,
            First = new FirstItem("table", "Noch keine Datenlisten", "Lege eine Tabelle an: Jede Zeile füllt ein Etikett.", "/DataLists/Edit", "Neue Datenliste"),
        };
    }
}
