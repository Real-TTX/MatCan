using System.Diagnostics;
using MatCan.Logic;
using MatCan.Services;
using MatCan.UiKit;

namespace MatCan.Tests.Web;

/// <summary>
/// The search of people over the templates (<see cref="TemplateSearch"/>: the gallery and the start page), measured on the real template files: what somebody types has to bring that thing first. Pure functions,
/// no database.
/// </summary>
public sealed class TemplateSearchTests
{
    /// <summary>The template files as the gallery sees them after the seeding.</summary>
    private static readonly Lazy<IReadOnlyList<TemplateFamilyRow>> Library = new(() => TemplateLogic.Group(TemplateSeeder.Slugs().Select(s => TemplateSeeder.ReadInfo(s)!).OrderBy(i => i.Order).Select((i, n) => new DesignRow
    {
        Id = n + 1,
        Name = i.Name,
        Category = i.Category,
        Description = i.Description,
        IsTemplate = true,
        Width = 100,
        Height = 100,
        TemplateFamily = i.Family,
        TemplateFamilyName = i.FamilyName,
        TemplateVariant = i.Variant,
        TemplateOccasion = i.Occasion,
        TemplateTags = i.Tags,
        TemplateFormat = i.Format,
        TemplateOrder = i.Order,
    })));

    private static List<string> Names(string query) => (TemplateSearch.Rank(Library.Value, query) ?? []).Select(h => h.Family.Name).ToList();

    private static DesignRow First(string query) => TemplateLogic.Gallery(Library.Value, new TemplateFilter(Query: query), 0, 1).Families[0].Shown;

    [Theory]
    [InlineData("Speisekarte", "Speisekarte A4")]
    [InlineData("Speisekarten", "Speisekarte A4")]
    [InlineData("Gutschein", "Gutschein")]
    [InlineData("Gutscheine", "Gutschein")]
    [InlineData("Visitenkarte", "Visitenkarte")]
    [InlineData("Visitenkarten", "Visitenkarte")]
    [InlineData("Tischkarte", "Hochzeit: Tischkarte")]
    [InlineData("Tischkarten", "Hochzeit: Tischkarte")]
    [InlineData("Preisschild", "Preisschild Obst & Gemüse")]
    [InlineData("Preisschilder", "Preisschild Obst & Gemüse")]
    [InlineData("Weihnachten", "Weihnachtskarte")]
    [InlineData("Weihnachtskarte", "Weihnachtskarte")]
    [InlineData("Einladung Kindergeburtstag", "Kindergeburtstag-Einladung")]
    [InlineData("Geburtstag", "Geburtstagskarte")]
    [InlineData("Geburt", "Geburtsanzeige")]
    [InlineData("Danke", "Dankeskarte")]
    [InlineData("Menükarte", "Hochzeit: Menükarte")]
    [InlineData("Urkunden", "Urkunde & Zertifikat")]
    [InlineData("Etiketten", "Etikett rund")]
    [InlineData("GRUSSKARTE", "Grußkarte „Alles Gute“")]
    public void The_first_hit_is_the_thing_that_was_asked_for(string query, string family) => Assert.Equal(family, Names(query)[0]);

    [Theory]
    [InlineData("Flyer", "Flyer", 5)]
    [InlineData("Plakat", "Plakat", 5)]
    [InlineData("Einladung", "Einladung", 5)]
    [InlineData("Aushang", "Aushang", 3)]
    public void A_kind_brings_that_kind_first(string query, string word, int count) => Assert.All(Names(query).Take(count), n => Assert.Contains(word, n, StringComparison.OrdinalIgnoreCase));

    [Theory]
    [InlineData("Einladug", "Einladung")]
    [InlineData("Geburstag", "Geburtstag")]
    [InlineData("Geburstagskarte", "Geburtstagskarte")]
    [InlineData("Speisekrate", "Speisekarte")]
    [InlineData("Gutshein", "Gutschein")]
    [InlineData("Weihnahten", "Weihnachten")]
    public void One_typing_mistake_brings_the_same_first_hit(string wrong, string right) => Assert.Equal(Names(right)[0], Names(wrong)[0]);

    [Fact]
    public void Compounds_are_understood_in_both_directions()
    {
        foreach (var query in new[] { "Hochzeitskarte", "Karte Hochzeit", "Hochzeitskarten", "Hochzeitskrate", "Hochzeitseinladung" })
        {
            var first = (TemplateSearch.Rank(Library.Value, query) ?? []).Take(5).ToList();
            Assert.True(first.Count == 5, query);
            Assert.All(first.Take(4), h => Assert.Contains(h.Family.Variants, v => (v.Name + " " + h.Family.Name + " " + v.TemplateTags).Contains("ochzeit", StringComparison.Ordinal)));
        }

        Assert.Equal("Flyer Osterbasar", Names("Osterflyer")[0]);
        Assert.Contains("Hochzeit: Tischkarte", Names("Karte"));
    }

    [Fact]
    public void Christmas_brings_no_wedding_and_no_word_of_a_description()
    {
        var hits = TemplateSearch.Rank(Library.Value, "Weihnachten")!;
        Assert.True(hits.Count >= 4);
        Assert.All(hits.Take(5), h => Assert.Equal("Feiertage", h.Family.Occasion));

        // "schlicht" and the like stand in many descriptions: what is found has the word somewhere better, or nobody has it
        foreach (var query in new[] { "Weihnachtskarte", "Gutschein", "Flyer", "Trauerkarte" })
        {
            var strong = AiSearchText.Tokens(query)[0][..5];
            Assert.All(TemplateSearch.Rank(Library.Value, query)!, h => Assert.Contains(h.Family.Variants, v
                => string.Join(' ', TemplateLogic.Fold(h.Family.Name), TemplateLogic.Fold(v.Name), TemplateLogic.Fold(v.TemplateTags), TemplateLogic.Fold(v.TemplateOccasion), TemplateLogic.Fold(v.Category)).Contains(strong, StringComparison.Ordinal)));
        }
    }

    [Theory]
    [InlineData("Kindergeburtstag Dino", "Kindergeburtstag – Dino")]
    [InlineData("Hochzeit Menü Winter", "Hochzeit Menükarte – Winter")]
    [InlineData("Einladung Hochzeit Boho", "Hochzeit Einladung (Klappkarte) – Boho")]
    [InlineData("Karte Hochzeit", "Hochzeit Menükarte – Klassisch Gold")]
    public void A_tile_starts_with_the_variant_that_was_asked_for(string query, string design) => Assert.Equal(design, First(query).Name);

    [Fact]
    public void Every_word_has_to_fit_and_a_word_nobody_knows_gives_nothing_alone()
    {
        Assert.Empty(TemplateSearch.Rank(Library.Value, "gibt-es-nicht-xyz")!);
        Assert.Empty(TemplateSearch.Rank(Library.Value, "Lebenslauf")!);
        Assert.Empty(TemplateSearch.Rank(Library.Value, "Kerzen Heirat")!);

        // a name next to words that fit well: rank what fits
        Assert.Equal(Names("Einladung"), Names("Einladung Bernd"));

        // nothing to look for: the gallery stays as it is
        Assert.Null(TemplateSearch.Rank(Library.Value, null));
        Assert.Null(TemplateSearch.Rank(Library.Value, "  "));
        Assert.Null(TemplateSearch.Rank(Library.Value, "Vorlagen"));
    }

    /// <summary>The swatches: every template has a colour, and the variants of a family are told apart by them (a family of the same cream three times would say nothing).</summary>
    [Fact]
    public void Every_template_has_a_colour_and_the_variants_differ()
    {
        var looks = TemplateSeeder.Slugs().Select(slug =>
        {
            using var file = System.Text.Json.JsonDocument.Parse(TemplateSeeder.Read(slug)!);
            return (TemplateSeeder.ReadInfo(slug)!.Family, Look: TemplateLooks.Read(file.RootElement.GetProperty("document").GetRawText()));
        }).ToList();
        Assert.All(looks, l => Assert.Matches("^#[0-9a-f]{6}$", l.Look.Colour ?? ""));
        Assert.All(looks, l => Assert.InRange(l.Look.Ratio, 0.2, 5));
        var families = looks.GroupBy(l => l.Family).ToList();
        var told = families.Count(g => g.Select(l => l.Look.Colour).Distinct().Count() >= Math.Min(3, g.Count()));
        Assert.True(told >= families.Count * 0.8, $"{told} of {families.Count} families have swatches that differ");

        Assert.Equal(new TemplateLook("#c0392b", 1), TemplateLooks.Read("""{"width":100,"height":50,"fold":"vertical","pages":[{"background":{"color":"#ffffff"},"elements":[{"type":"shape","x":0,"y":0,"w":50,"h":50,"fill":"#0000ff"},{"type":"shape","x":60,"y":10,"w":20,"h":20,"fill":"#c0392b"}]}]}"""));
        Assert.Equal(new TemplateLook(null, 1), TemplateLooks.Read("not json"));
        Assert.Equal(new TemplateLook(null, 1), TemplateLooks.Read(null));
    }

    /// <summary>Most cards write in nearly black on cream: the swatch is what one remembers instead, the gold of the frame and the green of the leaves (a Deko piece names its colour in its key).</summary>
    [Theory]
    [InlineData("hochzeit-einladung-flach-klassisch-gold", 25, 60)]
    [InlineData("hochzeit-tischkarte-botanisch-salbei", 90, 160)]
    [InlineData("hochzeit-antwortkarte-botanisch-salbei", 90, 160)]
    public void The_swatch_is_the_colour_one_remembers(string slug, double hueFrom, double hueTo)
    {
        using var file = System.Text.Json.JsonDocument.Parse(TemplateSeeder.Read(slug)!);
        var colour = System.Drawing.ColorTranslator.FromHtml(TemplateLooks.Read(file.RootElement.GetProperty("document").GetRawText()).Colour!);
        Assert.InRange(colour.GetHue(), hueFrom, hueTo);
        Assert.InRange(colour.GetBrightness(), 0.3, 0.7);
    }

    /// <summary>Up to five variants all have a swatch, more give four and the number of the rest; the variant of the picture is always among them.</summary>
    [Fact]
    public void A_tile_shows_a_handful_of_swatches()
    {
        static DesignRow Tile(int variants, long shown) => new() { Id = shown, Variants = variants, Siblings = [.. Enumerable.Range(1, variants).Select(i => new DesignRow { Id = i })] };
        static string Swatches(DesignRow tile)
        {
            var (shown, more) = LibraryUi.TileVariants(tile);
            return string.Join(',', shown.Select(v => v.Id)) + "+" + more;
        }

        Assert.Equal("+0", Swatches(Tile(1, 1)));
        Assert.Equal("1,2,3+0", Swatches(Tile(3, 2)));
        Assert.Equal("1,2,3,4,5+0", Swatches(Tile(5, 1)));
        Assert.Equal("1,2,3,4+14", Swatches(Tile(18, 4)));
        Assert.Equal("12,1,2,3+14", Swatches(Tile(18, 12)));
    }

    [Fact]
    public void Letters_typed_one_by_one_narrow_the_list_and_never_empty_it()
    {
        const string word = "geburtstagskarte";
        for (var i = 2; i <= word.Length; i++)
        {
            Assert.Contains("Geburtstagskarte", Names(word[..i]));
        }

        Assert.Equal("Geburtstagskarte", Names("gebur")[0]);
    }

    [Theory]
    [InlineData("karte", "karten", true)]
    [InlineData("schild", "schilder", true)]
    [InlineData("gutschein", "gutscheine", true)]
    [InlineData("bunte", "buntes", true)]
    [InlineData("post", "poster", false)]
    [InlineData("karte", "kartenspiel", false)]
    [InlineData("rot", "rose", false)]
    public void Two_forms_of_a_word(string a, string b, bool same)
    {
        Assert.Equal(same, TemplateSearch.Inflected(a, b));
        Assert.Equal(same, TemplateSearch.Inflected(b, a));
    }

    [Theory]
    [InlineData("einladug", "einladung", true)]
    [InlineData("karte", "krate", true)]
    [InlineData("karte", "kante", true)]
    [InlineData("karte", "kante!", false)]
    [InlineData("karte", "tarne", false)]
    public void One_mistake_is_one_letter_or_two_that_changed_places(string a, string b, bool one)
    {
        Assert.Equal(one, TemplateSearch.OneMistake(a, b));
        Assert.Equal(one, TemplateSearch.OneMistake(b, a));
    }

    /// <summary>
    /// The gallery asks once per pause in typing, over all templates. The words of the library are prepared once, then a search takes a few milliseconds; the limit is wide for a busy machine.
    /// </summary>
    [Fact]
    public void A_search_over_the_whole_library_is_quick()
    {
        Assert.True(Library.Value.Sum(f => f.Variants.Count) >= 600);
        Names("Speisekarte");
        var times = new List<double>();
        foreach (var query in new[] { "Einladung Kindergeburtstag", "Hochzeitskarte", "Karte zum 18. Geburtstag", "Einladug", "a5", "Flyer", "gibtesnicht" })
        {
            var watch = Stopwatch.StartNew();
            Names(query);
            times.Add(watch.Elapsed.TotalMilliseconds);
        }

        times.Sort();
        Assert.True(times[times.Count / 2] < 100, $"median {times[times.Count / 2]:0} ms, slowest {times[^1]:0} ms");
    }
}
