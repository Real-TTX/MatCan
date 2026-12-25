using System.Text.Json;
using MatCan.Logic;

namespace MatCan.Tests.Web;

/// <summary>The "Grafiken" of the editor, measured on the pack that really ships: what somebody types has to bring a coloured drawing of that thing first. Pure functions, no database.</summary>
public sealed class MotifSearchTests
{
    private static readonly Lazy<IReadOnlyList<AssetMotif>> Pack = new(() =>
    {
        var all = JsonSerializer.Deserialize<List<JsonElement>>(File.ReadAllText(Path.Combine(Core.RepoFiles.WwwRoot(), "builtin", "builtin.json")))!;
        return AssetMotifs.Of(all.Where(e => e.GetProperty("category").GetString() == MotifSearch.Category).Select((e, i) => new AssetRow
        {
            Id = i + 1,
            Key = e.GetProperty("key").GetString()!,
            Name = e.GetProperty("name").GetString()!,
            Category = MotifSearch.Category,
            Tags = string.Join(", ", e.GetProperty("tags").EnumerateArray().Select(t => t.GetString())),
        }));
    });

    private static MotifPage Search(string? query, string? group = null, int skip = 0, int take = 12) => MotifSearch.Page(Pack.Value, query, group, skip, take);

    private static List<string> Names(string query, int take = 6) => [.. Search(query, take: take).Motifs.Select(m => m.Name)];

    [Theory]
    [InlineData("Torte", "Geburtstagstorte")]
    [InlineData("Torten", "Geburtstagstorte")]
    [InlineData("Tannenbaum", "Tannenbaum")]
    [InlineData("Tannenbäume", "Tannenbaum")]
    [InlineData("Weihnachtsbaum", "Tannenbaum")]
    [InlineData("Ballon", "Ballon")]
    [InlineData("Ballons", "Ballontraube")]
    [InlineData("Luftballon", "Ballontraube")]
    [InlineData("Herz", "Herz")]
    [InlineData("Herzen", "Herz")]
    [InlineData("Pizza", "Pizza")]
    [InlineData("Burger", "Burger")]
    [InlineData("Eis", "Eis in der Waffel")]
    [InlineData("Katze", "Katze")]
    [InlineData("Hund", "Hund")]
    [InlineData("Einhorn", "Einhorn")]
    [InlineData("Fahrrad", "Fahrrad")]
    [InlineData("Feuerwehr", "Feuerwehrauto")]
    [InlineData("Stern", "Stern")]
    [InlineData("Auto", "Auto mit L-Schild")]
    [InlineData("Krone", "Prinzessinnenkrone")]
    [InlineData("Dino", "Dinosaurier")]
    [InlineData("Dinosarier", "Dinosaurier")]
    [InlineData("Kuh", "Kuh")]
    [InlineData("Fußball", "Fußball")]
    [InlineData("Fussball", "Fußball")]
    [InlineData("Regenbogen", "Regenbogen")]
    [InlineData("Wein", "Weintrauben")]
    public void The_first_hit_is_the_thing_that_was_asked_for(string query, string name) => Assert.Contains(name, Names(query, 3));

    [Theory]
    [InlineData("Torte")]
    [InlineData("Tannenbaum")]
    [InlineData("Ballon")]
    [InlineData("Herz")]
    [InlineData("Blume")]
    [InlineData("Stern")]
    [InlineData("Auto")]
    [InlineData("Pizza")]
    [InlineData("Hochzeit")]
    [InlineData("Weihnachten")]
    [InlineData("Ostern")]
    [InlineData("Geburtstag")]
    [InlineData("Kinder")]
    [InlineData("Tiere")]
    [InlineData("Halloween")]
    [InlineData("Sommer")]
    [InlineData("Rahmen")]
    public void The_words_people_type_first_find_drawings(string query) => Assert.NotEmpty(Search(query).Motifs);

    [Fact]
    public void The_best_hits_are_about_the_word_and_chance_hits_are_left_out()
    {
        Assert.All(Search("Blume", take: 12).Motifs, m => Assert.Contains("Blum", m.Group + " " + m.Name + " " + m.Cover.Tags));
        // "Stern" is no "Ostern", "Ei" no "Geschenk mit Schleife"
        Assert.DoesNotContain(Search("Stern", take: 100).Motifs, m => m.Name == "Osterkorb");
        Assert.True(Search("Tannenbaum", take: 100).Total < 40, "a precise word does not list half of the pack");
    }

    [Fact]
    public void A_colour_in_the_words_shows_the_motif_in_that_colour()
    {
        var gold = Search("Rahmen gold", take: 6).Motifs;
        Assert.All(gold, m => Assert.EndsWith("-gold", m.Cover.Key));
        var white = Search("Schneeflocke weiß").Motifs[0];
        Assert.EndsWith("-weiss", white.Cover.Key);
        Assert.Equal(Pack.Value.Single(m => m.Key == white.Key).Variants.Count, white.Variants.Count);
        Assert.Equal("deko-herzen-voll-rose", Search("Herz").Motifs[0].Cover.Key);
    }

    [Fact]
    public void A_word_nobody_knows_is_left_out_next_to_a_good_one_and_alone_finds_nothing()
    {
        Assert.Contains("Geburtstagstorte", Names("Torte Xaverine"));
        Assert.Empty(Search("Xaverine").Motifs);
        Assert.Empty(Search("Xaverine").Groups);
    }

    [Fact]
    public void Without_words_the_picks_come_first_and_every_group_can_be_opened_page_by_page()
    {
        var all = Search(null, take: 12);
        Assert.Equal(Pack.Value.Count, all.Total);
        Assert.Equal(MotifSearch.Picks.Take(12).Select(k => "deko-" + k), all.Motifs.Select(m => m.Key));
        Assert.Equal(["Motive", "Blumen & Blätter", "Konfetti & Ballons", "Herzen", "Rahmen", "Bänder & Siegel", "Ornamente", "Sterne", "Formen", "Muster", "Ecken", "Trenner"], all.Groups.Select(g => g.Group));
        Assert.Equal(all.Total, all.Groups.Sum(g => g.Count));
        foreach (var (group, count) in all.Groups)
        {
            var keys = new List<string>();
            for (var skip = 0; skip < count; skip += 48)
            {
                keys.AddRange(Search(null, group, skip, 48).Motifs.Select(m => m.Key));
            }

            Assert.Equal(count, keys.Distinct().Count());
        }
    }

    [Fact]
    public void Every_pick_exists_once_and_every_group_begins_with_picks()
    {
        Assert.All(MotifSearch.Picks, k => Assert.Contains(Pack.Value, m => m.Key == "deko-" + k));
        Assert.Equal(MotifSearch.Picks.Count, MotifSearch.Picks.Distinct().Count());
        Assert.All(Search(null).Groups, g => Assert.Contains(Search(null, g.Group, 0, 1).Motifs[0].Key["deko-".Length..], MotifSearch.Picks));
        Assert.True(Search(null).Motifs.Select(m => m.Group).Distinct().Count() >= 4, "the first twelve show more than one kind");
    }
}
