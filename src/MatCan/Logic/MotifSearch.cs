namespace MatCan.Logic;

/// <summary>A motif of the search, with the colour on top that was asked for.</summary>
public sealed record MotifHit(AssetMotif Motif, double Score);

/// <summary>What the panel "Elemente" gets: how many motifs fit, how many of them are in each group (in the order of the chips), and one page of them.</summary>
public sealed record MotifPage(int Total, IReadOnlyList<(string Group, int Count)> Groups, IReadOnlyList<AssetMotif> Motifs);

/// <summary>
/// The "Grafiken" of the editor: the coloured drawings that ship with the app (the Deko pack), one per motif with its colours (<see cref="AssetMotifs"/>), and the search over them. Words are understood
/// as in the gallery of templates (<see cref="TemplateSearch"/>: endings, compounds both ways, one typing mistake), so "Tannenbäume", "Weihnachtsbaum" and "Tanenbaum" find the fir tree. The name of a
/// motif says most, then its tags, then its group and its colours. Pure functions over the rows of the library.
/// </summary>
public static class MotifSearch
{
    /// <summary>The category of the pack in the library.</summary>
    public const string Category = "Deko";

    /// <summary>
    /// Shown first, everywhere (the panel, a group, equal hits of a search): picked by hand and looked at. The first twelve are what a person sees before they type, so they differ in theme and colour; the
    /// rest gives every group a good beginning. Keys without "deko-" and without a colour; a test keeps every one of them alive.
    /// </summary>
    public static readonly IReadOnlyList<string> Picks =
    [
        "konfetti-torte", "konfetti-ballons-fuenf", "blumen-blumenkranz", "herzen-ballon", "motive-sonne-brille", "motive-fliegenpilz",
        "motive-monstera-blatt", "motive-rennwagen", "motive-lebkuchenherz-guss", "motive-kaffeetasse", "motive-teddy", "motive-schmetterling",
        "motive-einhorn", "motive-pizza", "motive-cupcake", "motive-hund", "motive-sonnenblume", "motive-tannenbaum", "motive-rakete", "motive-dinosaurier", "motive-marktstand", "motive-weintrauben", "motive-riesenrad", "motive-sektglaeser", "motive-flamingo", "motive-fussball",
        "blumen-rose", "blumen-pfingstrose", "blumen-eukalyptuszweig", "blumen-wiese", "blumen-margerite", "blumen-lavendel", "blumen-lorbeerkranz", "blumen-tannenzweig",
        "konfetti-streuung", "konfetti-geschenk", "konfetti-wimpelkette", "konfetti-partyhut", "konfetti-luftschlangen", "konfetti-ballon",
        "herzen-voll", "herzen-doppelt", "herzen-kranz", "herzen-streuung", "herzen-girlande",
        "rahmen-bogen", "rahmen-blueten-hoch", "rahmen-doppellinie-hoch", "rahmen-ranke-hoch", "rahmen-deco-hoch", "rahmen-schnoerkel-hoch",
        "baender-banderole", "baender-schleife", "baender-siegel-wachs", "baender-rosette", "baender-starburst", "baender-washi",
        "ornamente-schnoerkel-breit", "ornamente-mandala", "ornamente-faecher", "ornamente-schwung",
        "sterne-stern", "sterne-funkeln", "sterne-himmel", "sterne-kranz", "sterne-sternschnuppe",
        "formen-regenbogen", "formen-sonne", "formen-wolke-1", "formen-aquarell", "formen-pinsel-1", "formen-blob-1",
        "muster-konfettipunkte", "muster-bluemchen", "muster-blaetter", "muster-regenbogen", "muster-punkte", "muster-karo",
        "ecken-blueten", "ecken-ranke", "ecken-eukalyptus", "ecken-konfetti",
        "trenner-blattreihe", "trenner-schnoerkel", "trenner-herz", "trenner-sterne",
    ];

    private static readonly Dictionary<string, int> PickRank = Picks.Select((key, i) => ("deko-" + key, i)).ToDictionary(x => x.Item1, x => x.i, StringComparer.Ordinal);

    private static int Order(AssetMotif motif) => PickRank.TryGetValue(motif.Key, out var rank) ? rank : int.MaxValue;

    /// <summary>One page of the motifs for a person who is signed in.</summary>
    public static async Task<MotifPage> PageAsync(Biz biz, string? query, string? group, int skip, int take)
        => Page(await AssetMotifs.OfCategoryAsync(biz, Category), query, group, skip, take);

    /// <summary>The motifs that fit the words (all of them without a word), those of one group when one is named; the groups are counted over everything the words fit.</summary>
    public static MotifPage Page(IReadOnlyList<AssetMotif> motifs, string? query, string? group, int skip, int take)
    {
        // OrderBy keeps the order of equal ones: the picks first, then by group and name as the library lists them
        var found = Rank(motifs, query) is { } hits ? [.. hits.Select(h => h.Motif)] : motifs.OrderBy(Order).ToList();
        var groups = found.GroupBy(m => m.Group).Select(g => (g.Key, g.Count())).OrderBy(g => AssetMotifs.Rank(g.Key)).ToList();
        if (!string.IsNullOrWhiteSpace(group))
        {
            found = [.. found.Where(m => string.Equals(m.Group, group.Trim(), StringComparison.OrdinalIgnoreCase))];
        }

        return new MotifPage(found.Count, groups, [.. found.Skip(Math.Max(0, skip)).Take(Math.Clamp(take, 1, 100))]);
    }

    // ------------------------------------------------------------------------------------------------ the ranking

    private const double WName = 10, WTags = 6, WGroup = 5, WColour = 5;

    /// <summary>Hits below this share of the best one are chance: a part of a tag somewhere next to motifs that ARE the word.</summary>
    private const double Cut = 0.3;

    /// <summary>The words of a motif: what all its colours have in common, and per colour (in their order) its own.</summary>
    private sealed record Fields(string[] Name, string[] Tags, string[] Group, string[][] Colours);

    private static Fields Prepare(AssetMotif motif)
    {
        var tags = motif.Variants.Select(v => AiSearchText.Words(v.Asset.Tags.Replace(',', ' ')).ToHashSet(StringComparer.Ordinal)).ToList();
        var common = tags.Skip(1).Aggregate(tags[0], (all, next) => [.. all.Where(next.Contains)]);
        // "Deko" is on every piece, and "Kinder" on every motif drawn for a child's birthday: the first says nothing, the second is a good answer to "Kinder" only
        common.Remove("deko");
        var colours = motif.Variants.Select((v, i) => (string[])(v.Colour is null ? [] : [.. AiSearchText.Words(v.Colour), .. tags[i].Where(t => !common.Contains(t))])).ToArray();
        return new Fields(AiSearchText.Words(motif.Name), [.. common], AiSearchText.Words(motif.Group), colours);
    }

    /// <summary>
    /// The motifs that answer every word, best first; null when there is no word to look for. A word nobody knows is left out when the others fit ("Torte Lena"); a colour puts the variant in that colour
    /// on top ("Rahmen gold").
    /// </summary>
    public static IReadOnlyList<MotifHit>? Rank(IReadOnlyList<AssetMotif> motifs, string? query)
    {
        var tokens = AiSearchText.Tokens(query);
        if (tokens.Count == 0)
        {
            return null;
        }

        var fields = motifs.Select(Prepare).ToList();
        var words = fields.SelectMany(f => f.Name.Concat(f.Tags).Concat(f.Group).Concat(f.Colours.SelectMany(c => c))).ToHashSet(StringComparer.Ordinal);
        var known = tokens.Select(t => TemplateSearch.Read(t, words, words)).Where(r => r.Count > 0).ToList();
        if (known.Count == 0)
        {
            return [];
        }

        var hits = new List<MotifHit>();
        for (var i = 0; i < motifs.Count; i++)
        {
            var scores = known.Select(readings => Score(fields[i], readings)).ToList();
            if (scores.All(s => s > 0))
            {
                hits.Add(new MotifHit(InColour(motifs[i], fields[i], known), scores.Sum()));
            }
        }

        var ranked = hits.OrderByDescending(h => Math.Round(h.Score, 2)).ThenBy(h => Order(h.Motif)).ToList();
        return [.. ranked.TakeWhile(h => h.Score >= ranked[0].Score * Cut)];
    }

    /// <summary>What a word is worth: its best reading, and for a compound nobody has as one word the mean of its parts, which all have to be there.</summary>
    private static double Score(Fields f, List<TemplateSearch.Reading> readings)
    {
        var best = 0.0;
        foreach (var reading in readings)
        {
            var parts = reading.Parts.Select(p => Field(f, p)).ToList();
            if (parts.All(p => p > 0))
            {
                best = Math.Max(best, parts.Average() * reading.Factor);
            }
        }

        return best;
    }

    /// <summary>The best field, a little for the others that have the word too, and more the less else the name says ("Herz" before "Herz mit Pfeil").</summary>
    private static double Field(Fields f, Dictionary<string, double> fits)
    {
        var name = TemplateSearch.Best(f.Name, fits);
        double[] scores = [name * WName, TemplateSearch.Best(f.Tags, fits) * WTags, TemplateSearch.Best(f.Group, fits) * WGroup, f.Colours.Max(c => TemplateSearch.Best(c, fits)) * WColour];
        var best = scores.Max();
        return best == 0 ? 0 : best + (0.15 * (scores.Sum() - best)) + (name > 0 ? 3 * name / f.Name.Length : 0);
    }

    /// <summary>The motif with the colour on top that the words name best; as it is when they name none.</summary>
    private static AssetMotif InColour(AssetMotif motif, Fields f, List<List<TemplateSearch.Reading>> known)
    {
        if (motif.Variants.Count < 2)
        {
            return motif;
        }

        var worth = f.Colours.Select(c => known.Sum(readings => readings.Max(r => r.Parts.Max(p => TemplateSearch.Best(c, p))))).ToList();
        var best = worth.IndexOf(worth.Max());
        return best == 0 ? motif : motif with { Variants = [motif.Variants[best], .. motif.Variants.Where((_, i) => i != best)] };
    }
}
