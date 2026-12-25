using MatCan.Logic;
using MatCan.UiKit;

namespace MatCan.Tests.Web;

/// <summary>The motifs of the built-in images (one tile per drawing, its colours together) and what they show.</summary>
public sealed class AssetMotifTests
{
    private static long _id;

    private static AssetRow Row(string key, string name, string category = "Deko", string tags = "") => new() { Id = ++_id, Key = key, Name = name, Category = category, Tags = tags, ContentHash = "0123456789abcdef" };

    private static readonly AssetRow[] Pack =
    [
        Row("flag-de", "Deutschland", "Flaggen"),
        Row("deko-rahmen-fein-gold", "Rahmen · Feine Linie (Gold)", tags: "rahmen, gold"),
        Row("deko-rahmen-fein-salbei", "Rahmen · Feine Linie (Salbei)", tags: "rahmen, salbei"),
        Row("deko-motive-eheringe-gold", "Motive · Eheringe (Gold)"),
        Row("deko-motive-eheringe-schwarz", "Motive · Eheringe (Schwarz)"),
        Row("deko-motive-ringe-gold", "Motive · Eheringe (Gold)"),
        Row("deko-motive-kerze", "Motive · Kerze (rund)"),
    ];

    [Fact]
    public void The_colours_of_a_drawing_are_one_motif_and_two_drawings_with_one_name_stay_two()
    {
        var motifs = AssetMotifs.Of(Pack);
        Assert.Equal(["Motive|Eheringe|2", "Motive|Eheringe|1", "Motive|Kerze (rund)|1", "Rahmen|Feine Linie|2", "Flaggen|Deutschland|1"], motifs.Select(m => $"{m.Group}|{m.Name}|{m.Variants.Count}").ToArray());
        Assert.Equal("Gold, Salbei", string.Join(", ", motifs[3].Variants.Select(v => v.Colour)));
        // brackets that are not a colour of the pack belong to the name
        Assert.Null(motifs[2].Variants[0].Colour);
    }

    [Fact]
    public void A_search_for_a_colour_shows_the_motif_in_that_colour()
    {
        var frame = AssetMotifs.Of(Pack).Single(m => m.Group == "Rahmen");
        Assert.Equal("deko-rahmen-fein-gold", frame.Cover.Key);
        Assert.True(frame.Matches("rahmen salbei"));
        Assert.False(frame.Matches("rahmen navy"));
        Assert.Equal("deko-rahmen-fein-salbei", frame.FirstFor("salbei").Cover.Key);
        Assert.Equal(2, frame.FirstFor("salbei").Variants.Count);
        Assert.Same(frame, frame.FirstFor("feine"));
    }

    [Fact]
    public void A_tile_shows_five_swatches_and_counts_the_rest()
    {
        AssetRow[] rows = [.. AssetMotifs.Colours.Take(8).Select(c => Row("deko-form-kreis-" + c.Value, $"Formen · Kreis ({c.Key})"))];
        var html = LibraryUi.Swatches(AssetMotifs.Of(rows).Single()).ToHtml();
        Assert.Equal(5, html.Split("dt-swatch dt-swatch--").Length - 1);
        Assert.Contains(">+3<", html);
        Assert.Contains("Farben: Gold", html);
        Assert.Equal("", LibraryUi.Swatches(AssetMotifs.Of(rows.Take(1)).Single()).ToHtml());
    }

    [Fact]
    public void Every_colour_has_a_style()
    {
        var css = File.ReadAllText(Path.Combine(Core.RepoFiles.WwwRoot(), "css", "assets.css"));
        Assert.All(AssetMotifs.Colours.Values, slug => Assert.Contains($".dt-swatch--{slug} ", css));
    }
}

/// <summary>The texts of the design select of a series: the plain name, and only for a name that occurs twice what tells them apart.</summary>
public sealed class DesignChoiceLabelTests
{
    private static readonly DateTime Day = new(2026, 12, 20, 9, 0, 0, DateTimeKind.Utc);

    private static DesignFacts Fact(long id, string name, string? area = null, string size = "148 × 210 mm", int days = 0, int minutes = 0)
        => new(id, name, area == "Vorlage" ? DesignChoices.Templates : DesignChoices.Mine, area, size, Day.AddDays(days).AddMinutes(minutes));

    [Fact]
    public void A_name_that_occurs_once_stays_as_it_is()
        => Assert.Equal("Speisekarte", DesignChoices.Labels([Fact(1, "Speisekarte"), Fact(2, "Etikett")])[1]);

    [Fact]
    public void A_copy_and_its_template_are_told_apart_by_the_word_template()
    {
        var labels = DesignChoices.Labels([Fact(1, "Speisekarte"), Fact(2, "Speisekarte", "Vorlage"), Fact(3, "Speisekarte", "Team Küche")]);
        Assert.Equal(["Speisekarte", "Speisekarte · Vorlage", "Speisekarte · Team Küche"], new[] { labels[1], labels[2], labels[3] });
    }

    [Fact]
    public void Then_the_size_then_the_day_then_the_minute()
    {
        Assert.Equal(["Karte · 100 × 100 mm", "Karte · 148 × 210 mm"], DesignChoices.Labels([Fact(1, "Karte", size: "100 × 100 mm"), Fact(2, "Karte")]).Values.ToArray());
        Assert.Equal(["Karte · 20.12.2026", "Karte · 21.12.2026"], DesignChoices.Labels([Fact(1, "Karte"), Fact(2, "Karte", days: 1)]).Values.ToArray());
        var times = DesignChoices.Labels([Fact(1, "Karte"), Fact(2, "Karte", minutes: 5)]);
        Assert.Matches(@"^Karte · \d\d:00$", times[1]);
        Assert.Matches(@"^Karte · \d\d:05$", times[2]);
    }
}

/// <summary>What a list says when it shows nothing: nothing yet, or nothing that matches.</summary>
public sealed class ListStateTests
{
    private static ToolbarModel Bar(int total) => new() { Id = "x", Action = "/Assets", Total = total, Keep = new Dictionary<string, string?> { ["art"] = "mitgeliefert" } };

    [Fact]
    public void Only_a_list_with_nothing_in_it_shows_the_first_step()
    {
        var first = new FirstItem("table", "Noch keine", "Lege eine an.");
        var table = new TableModel { Id = "t", Caption = "T", Columns = [], Rows = [], First = first };
        Assert.True((table with { List = Bar(0) }).ShowsFirst);
        Assert.False((table with { List = Bar(3) }).ShowsFirst);
        Assert.False((table with { List = Bar(0), First = null }).ShowsFirst);
    }

    [Fact]
    public void Resetting_a_list_keeps_the_tab_that_is_open() => Assert.Equal("/Assets?art=mitgeliefert", Bar(3).ResetUrl);

    [Fact]
    public void A_row_has_a_pencil_only_for_the_person_who_may_change_it()
    {
        Assert.Equal(("edit", "Bearbeiten"), (RowAction.EditOrView(true, "/x").Icon, RowAction.EditOrView(true, "/x").Label));
        Assert.Equal(("eye", "Ansehen"), (RowAction.EditOrView(false, "/x").Icon, RowAction.EditOrView(false, "/x").Label));
    }
}
