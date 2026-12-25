using MatCan.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Logic;

/// <summary>One colour of a motif; <see cref="Colour"/> is null for a drawing that exists once.</summary>
public sealed record AssetVariant(string? Colour, AssetRow Asset);

/// <summary>A drawing of the built-in library with all its colours: one tile, not one per file.</summary>
public sealed record AssetMotif(string Key, string Group, string Name, IReadOnlyList<AssetVariant> Variants)
{
    /// <summary>The colour the tile shows: the first one, the one the drawing was made in.</summary>
    public AssetRow Cover => Variants[0].Asset;

    /// <summary>The words a search looks through: the names, tags and keys of every colour.</summary>
    public bool Matches(string text) => Variants.Any(v => Matches(v.Asset, text));

    /// <summary>The motif with the colour on top that the words ask for ("Rahmen gold" shows the golden one).</summary>
    public AssetMotif FirstFor(string text)
        => Variants.FirstOrDefault(v => Matches(v.Asset, text)) is { } hit && hit != Variants[0] ? this with { Variants = [hit, .. Variants.Where(v => v != hit)] } : this;

    private static bool Matches(AssetRow asset, string text)
        => text.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .All(word => asset.Name.Contains(word, StringComparison.OrdinalIgnoreCase) || asset.Tags.Contains(word, StringComparison.OrdinalIgnoreCase) || asset.Key.Contains(word, StringComparison.OrdinalIgnoreCase));
}

/// <summary>
/// The images MatCan ships, as motifs. The pack names its files "Gruppe · Motiv (Farbe)" with a key that ends with the colour (tools/deko): 707 files are 442 drawings. Two drawings may have the
/// same name, so the key without its colour tells them apart, not the name.
/// </summary>
public static class AssetMotifs
{
    /// <summary>The colours of the pack: how a name says them and how the key ends. The swatches of the page have a style per key (assets.css, <c>dt-swatch--…</c>).</summary>
    public static readonly IReadOnlyDictionary<string, string> Colours = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        ["Gold"] = "gold", ["Rosé"] = "rose", ["Salbei"] = "salbei", ["Navy"] = "navy", ["Schwarz"] = "schwarz", ["Weiß"] = "weiss", ["Tanne"] = "tanne", ["Bordeaux"] = "bordeaux",
        ["Bunt"] = "bunt", ["Pastell"] = "pastell", ["Herbst"] = "herbst", ["Boho"] = "boho",
    };

    /// <summary>The groups in the order of the page: what people look for first (pictures, flowers, party) before frames, ornaments and signs. A group that is not named comes after them.</summary>
    private static readonly string[] GroupOrder =
        ["Motive", "Blumen & Blätter", "Konfetti & Ballons", "Herzen", "Rahmen", "Bänder & Siegel", "Ornamente", "Sterne", "Formen", "Muster", "Ecken", "Trenner", "Siegel", "Flaggen"];

    /// <summary>Where a group stands in the list and in the filter.</summary>
    public static int Rank(string group) => Array.IndexOf(GroupOrder, group) is var i and >= 0 ? i : GroupOrder.Length;

    /// <summary>What the platform ships, for everybody who is signed in.</summary>
    private static IQueryable<AssetRow> BuiltIn(Biz biz) => AssetLogic.Query(biz).Where(a => a.SpaceId == null);

    /// <summary>All motifs, by group and name.</summary>
    public static async Task<List<AssetMotif>> AllAsync(Biz biz) => Of(await BuiltIn(biz).OrderBy(a => a.Id).ToListAsync());

    /// <summary>The motifs of one category ("Deko": the coloured drawings of the editor, without flags and seals).</summary>
    public static async Task<List<AssetMotif>> OfCategoryAsync(Biz biz, string category) => Of(await BuiltIn(biz).Where(a => a.Category == category).OrderBy(a => a.Id).ToListAsync());

    /// <summary>The motif an image belongs to, with its other colours; null for an image of a person.</summary>
    public static async Task<AssetMotif?> OfAssetAsync(Biz biz, AssetRow asset)
    {
        if (asset.SpaceId is not null)
        {
            return null;
        }

        var key = Split(asset).Key;
        var candidates = await BuiltIn(biz).Where(a => a.Key.StartsWith(key)).OrderBy(a => a.Id).ToListAsync();
        return Of(candidates).FirstOrDefault(m => m.Variants.Any(v => v.Asset.Id == asset.Id));
    }

    /// <summary>Groups images (in the order they were shipped) to motifs, sorted by group and name.</summary>
    public static List<AssetMotif> Of(IEnumerable<AssetRow> assets)
        => [.. assets.Select(a => (Asset: a, Part: Split(a))).GroupBy(x => x.Part.Key)
            .Select(g => new AssetMotif(g.Key, g.First().Part.Group, g.First().Part.Name, [.. g.Select(x => new AssetVariant(x.Part.Colour, x.Asset))]))
            .OrderBy(m => Rank(m.Group)).ThenBy(m => m.Name, StringComparer.Create(Services.Fmt.Culture, ignoreCase: true)).ThenBy(m => m.Key, StringComparer.Ordinal)];

    /// <summary>The parts of "Rahmen · Doppellinie hoch (Gold)"; an image without a group in its name (a flag, a seal) has its category as the group.</summary>
    private static (string Key, string Group, string Name, string? Colour) Split(AssetRow asset)
    {
        var name = asset.Name;
        var group = asset.Category;
        if (name.IndexOf(" · ", StringComparison.Ordinal) is var dot and > 0)
        {
            group = name[..dot];
            name = name[(dot + 3)..];
        }

        if (name.EndsWith(')') && name.LastIndexOf(" (", StringComparison.Ordinal) is var open and > 0 && name[(open + 2)..^1] is var colour
            && Colours.TryGetValue(colour, out var slug) && asset.Key.EndsWith("-" + slug, StringComparison.Ordinal))
        {
            return (asset.Key[..^(slug.Length + 1)], group, name[..open], colour);
        }

        return (asset.Key, group, name, null);
    }
}
