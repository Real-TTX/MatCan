namespace MatCan.UiKit;

/// <summary>
/// The tabs of "Serien" (one item of the menu, three lists): Datenlisten, Serienausgaben and Druckbögen. Every tab is a page of its own; the three list pages draw them with
/// <c>&lt;partial name="_LinkTabs" model="SeriesTabs.For(SeriesTabs.Lists)" /&gt;</c>.
/// </summary>
public static class SeriesTabs
{
    public const string Lists = "datenlisten";
    public const string Outputs = "serienausgaben";
    public const string Sheets = "druckboegen";

    public static LinkTabsModel For(string active) => new("Serien",
    [
        new(Lists, "Datenlisten", "/DataLists", "table"),
        new(Outputs, "Serienausgaben", "/Outputs", "dt:printer"),
        new(Sheets, "Druckbögen", "/Sheets", "dt:tags"),
    ], active);
}
