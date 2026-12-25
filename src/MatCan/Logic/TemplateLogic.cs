using System.Globalization;
using System.Text;
using MatCan.Core.Documents;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Logic;

/// <summary>
/// The variants of one kind of template (plan 6): "Geburtstagskarte" in the styles Klassisch, Modern, Verspielt. A template without a family is a family of one (its key is <c>t&lt;id&gt;</c>).
/// <see cref="Variants"/> is sorted by <c>TemplateOrder</c>, then id; the first one is the one the tile shows, unless a search or a format asked for another one (<see cref="Shown"/>).
/// </summary>
public sealed record TemplateFamilyRow(string Key, string Name, string? Occasion, string? Category, IReadOnlyList<DesignRow> Variants)
{
    public DesignRow First => Variants[0];

    /// <summary>The variant a tile starts with: the one the search or the format filter found, else the first.</summary>
    public DesignRow Shown { get; init; } = Variants[0];
}

/// <summary>What the gallery narrows by: the occasion, the format key, the search text. Anything blank is "all".</summary>
public sealed record TemplateFilter(string? Occasion = null, string? Format = null, string? Query = null);

/// <summary>An entry of a filter list with its count of families ("Hochzeit (14)"); <paramref name="Group"/> is the group of a format.</summary>
public sealed record TemplateFacet(string Key, string Name, int Count, string? Group = null);

/// <summary>One page of the gallery: the families of the page, how many there are in all (for the filter), and the lists for the filters, counted with the other filter applied.</summary>
public sealed record TemplateGallery(int Total, int Templates, IReadOnlyList<TemplateFamilyRow> Families, IReadOnlyList<TemplateFacet> Occasions, IReadOnlyList<TemplateFacet> Formats);

/// <summary>The gallery of templates: families, occasions, formats, search (docs/PLAN-TEMPLATES.md section 2). The person sees the templates of the platform and of their own areas, as before.</summary>
public static class TemplateLogic
{
    public const int PageSize = 24;
    public const int MaxPageSize = 60;

    /// <summary>
    /// Lower case without accents, umlauts as their base letter (ä to a, ß to ss): "grusskarte" finds "Grußkarte", "kinder" finds "Kinder &amp; Familie". The JS twin is <c>D.fold</c> of the designer.
    /// </summary>
    public static string Fold(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return "";
        }

        var decomposed = text.ToLowerInvariant().Replace("ß", "ss", StringComparison.Ordinal).Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(decomposed.Length);
        foreach (var c in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)
            {
                sb.Append(c);
            }
        }

        return sb.ToString().Normalize(NormalizationForm.FormC);
    }

    /// <summary>All the templates the person may use as families, in the order of the gallery: by occasion (the order of the list, none last), then the number of the family's first file, then the name.</summary>
    public static async Task<List<TemplateFamilyRow>> FamiliesAsync(Biz biz)
    {
        biz.RequireSignedIn();
        var rows = await DesignLogic.TemplateQuery(biz).ToListAsync();
        return Group(rows);
    }

    /// <summary>Groups template rows into families (see <see cref="TemplateFamilyRow"/>) and orders them.</summary>
    public static List<TemplateFamilyRow> Group(IEnumerable<DesignRow> rows)
    {
        var families = rows
            .GroupBy(d => string.IsNullOrEmpty(d.TemplateFamily) ? "t" + d.Id.ToString(CultureInfo.InvariantCulture) : d.TemplateFamily!)
            .Select(g =>
            {
                var variants = g.OrderBy(d => d.TemplateOrder).ThenBy(d => d.Id).Select(d => d with { Variants = g.Count() }).ToList();
                var first = variants[0];
                var name = string.IsNullOrWhiteSpace(first.TemplateFamilyName) ? first.Name : first.TemplateFamilyName!;
                return new TemplateFamilyRow(g.Key, name, first.TemplateOccasion, first.Category, variants);
            })
            .ToList();
        var occasionOrder = TemplateMeta.Occasions.ToList();
        int Rank(string? occasion) => occasion is null ? int.MaxValue : occasionOrder.IndexOf(occasion) is var i and >= 0 ? i : int.MaxValue - 1;
        return [.. families.OrderBy(f => Rank(f.Occasion)).ThenBy(f => f.First.TemplateOrder == 0 ? int.MaxValue : f.First.TemplateOrder).ThenBy(f => f.Name, StringComparer.CurrentCultureIgnoreCase).ThenBy(f => f.First.Id)];
    }

    /// <summary>The family that holds the template, with the colours and proportions of its variants (null when the person may not see it or it is no template).</summary>
    public static async Task<TemplateFamilyRow?> FamilyOfAsync(Biz biz, long templateId)
    {
        var family = (await FamiliesAsync(biz)).FirstOrDefault(f => f.Variants.Any(v => v.Id == templateId));
        return family is null ? null : family with { Variants = [.. await TemplateLooks.FillAsync(biz, family.Variants)] };
    }

    private static bool HasFormat(DesignRow variant, string? format) => string.IsNullOrEmpty(format) || string.Equals(variant.TemplateFormat, format, StringComparison.OrdinalIgnoreCase);

    private static bool MatchesFormat(TemplateFamilyRow family, string? format) => family.Variants.Any(v => HasFormat(v, format));

    /// <summary>The occasion filter: empty = all, <see cref="NoOccasion"/> = the templates without one (the chip "Weitere"), else the occasion.</summary>
    private static bool MatchesOccasion(TemplateFamilyRow family, string? occasion)
        => string.IsNullOrEmpty(occasion) || (occasion == NoOccasion ? family.Occasion is null : string.Equals(family.Occasion, occasion, StringComparison.OrdinalIgnoreCase));

    /// <summary>The key of the filter entry for templates that have no occasion.</summary>
    public const string NoOccasion = "none";

    /// <summary>
    /// The families that fit the filter, then a page of them (<paramref name="skip"/>, <paramref name="take"/>). Without a search they stand in the order of the gallery (by occasion), with one the best hits
    /// come first (<see cref="TemplateSearch"/>).
    /// </summary>
    public static async Task<TemplateGallery> GalleryAsync(Biz biz, TemplateFilter filter, int skip = 0, int take = PageSize)
    {
        var gallery = Gallery(await FamiliesAsync(biz), filter, skip, take);
        var looks = (await TemplateLooks.FillAsync(biz, [.. gallery.Families.SelectMany(f => f.Variants)])).ToDictionary(v => v.Id);
        return gallery with { Families = [.. gallery.Families.Select(f => f with { Variants = [.. f.Variants.Select(v => looks[v.Id])], Shown = looks[f.Shown.Id] })] };
    }

    /// <summary>
    /// The rows of single templates (the start page) as tiles need them: with the variants of their family (<see cref="DesignRow.Siblings"/>, <see cref="DesignRow.Variants"/>), the colours and the
    /// proportions. The order stays.
    /// </summary>
    public static async Task<List<DesignRow>> WithVariantsAsync(Biz biz, IReadOnlyList<DesignRow> templates)
    {
        var keys = templates.Select(t => t.TemplateFamily).Where(k => !string.IsNullOrEmpty(k)).Distinct().ToList();
        var siblings = keys.Count == 0 ? [] : await DesignLogic.TemplateQuery(biz).Where(d => d.TemplateFamily != null && keys.Contains(d.TemplateFamily)).ToListAsync();
        var looks = (await TemplateLooks.FillAsync(biz, [.. templates.Concat(siblings).DistinctBy(d => d.Id)])).ToDictionary(d => d.Id);
        var families = Group(siblings).ToDictionary(f => f.Key, f => f.Variants.Select(v => looks[v.Id] with { Variants = v.Variants }).ToList(), StringComparer.Ordinal);
        return [.. templates.Select(t => looks[t.Id] with { Variants = families.TryGetValue(t.TemplateFamily ?? "", out var family) ? family.Count : 1, Siblings = family ?? [] })];
    }

    public static TemplateGallery Gallery(IReadOnlyList<TemplateFamilyRow> all, TemplateFilter filter, int skip, int take)
    {
        var query = (filter.Query ?? "").Trim();
        if (query.Length > 100)
        {
            query = query[..100];
        }

        var hits = TemplateSearch.Rank(all, query);
        var hitOf = hits?.ToDictionary(h => h.Family.Key, StringComparer.Ordinal);
        var occasion = filter.Occasion == NoOccasion ? NoOccasion : TemplateMeta.OccasionOf(filter.Occasion);
        var format = string.IsNullOrWhiteSpace(filter.Format) ? null : FormatPresets.Find(filter.Format.Trim())?.Key;
        var searched = hits is null ? all : hits.Select(h => h.Family).ToList();

        var matching = searched.Where(f => MatchesOccasion(f, occasion) && MatchesFormat(f, format)).ToList();

        // the counts of the filter lists: each is counted with the OTHER filter applied, so a click never leads to an empty page
        var occasions = TemplateMeta.Occasions
            .Select(o => new TemplateFacet(o, o, searched.Count(f => string.Equals(f.Occasion, o, StringComparison.OrdinalIgnoreCase) && MatchesFormat(f, format))))
            .Where(f => f.Count > 0)
            .ToList();
        var other = searched.Count(f => f.Occasion is null && MatchesFormat(f, format));
        if (other > 0)
        {
            occasions.Add(new TemplateFacet(NoOccasion, "Weitere", other));
        }

        var formatKeys = searched.Where(f => MatchesOccasion(f, occasion)).SelectMany(f => f.Variants.Select(v => v.TemplateFormat).Where(k => !string.IsNullOrEmpty(k)).Distinct(StringComparer.OrdinalIgnoreCase).Select(k => (Family: f, Key: k!)))
            .GroupBy(x => x.Key, StringComparer.OrdinalIgnoreCase)
            .Select(g => (Preset: FormatPresets.Find(g.Key), Key: g.Key, Count: g.Select(x => x.Family.Key).Distinct().Count()))
            .Where(x => x.Preset is not null)
            .OrderBy(x => FormatPresets.All.ToList().FindIndex(p => p.Key == x.Preset!.Key))
            .Select(x => new TemplateFacet(x.Preset!.Key, x.Preset.ShortName, x.Count, x.Preset.Group))
            .ToList();

        var size = Math.Clamp(take, 1, MaxPageSize);
        var page = matching.Skip(Math.Max(0, skip)).Take(size).Select(f => f with { Shown = hitOf?.GetValueOrDefault(f.Key)?.Start(v => HasFormat(v, format)) ?? f.Variants.FirstOrDefault(v => HasFormat(v, format)) ?? f.First }).ToList();
        return new TemplateGallery(matching.Count, all.Sum(f => f.Variants.Count), page, occasions, formatKeys);
    }
}
