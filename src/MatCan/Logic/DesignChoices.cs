using MatCan.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Logic;

/// <summary>A design in the select of a series: the text of the option and the heading it stands under.</summary>
public sealed record DesignChoice(long Id, string Label, string Group);

/// <summary>What is known about a design when it is offered; <see cref="Area"/> is the team or "Vorlage", null for the personal area.</summary>
public sealed record DesignFacts(long Id, string Name, string Group, string? Area, string Size, DateTime Changed);

/// <summary>
/// The designs a series can print, for its select. The app ships about 700 templates: the person's own designs come first, the one worked on last on top, and the templates stand under a heading
/// of their own. Two with the same name are told apart by what differs (a copy is named like its template).
/// </summary>
public static class DesignChoices
{
    public const string Mine = "Meine Designs";
    public const string Shared = "Freigegeben";
    public const string Templates = "Vorlagen";

    /// <summary><paramref name="also"/> is a design that must be offered even when no list shows it (the one the person came from).</summary>
    public static async Task<List<DesignChoice>> ForSeriesAsync(Biz biz, long? also = null)
    {
        var spaces = (await SpaceLogic.MySpacesAsync(biz)).ToDictionary(s => s.Id);
        var rows = await DesignLogic.Query(biz).Select(d => new { d.Id, d.Name, d.IsTemplate, d.SpaceId, d.Width, d.Height, d.Unit, d.UpdateDate }).ToListAsync();
        if (also is { } wanted && rows.All(d => d.Id != wanted) && await DesignLogic.GetAsync(biz, wanted) is { } missing)
        {
            rows.Add(new { missing.Id, missing.Name, missing.IsTemplate, missing.SpaceId, missing.Width, missing.Height, missing.Unit, missing.UpdateDate });
        }

        var facts = rows.Select(d =>
        {
            var space = d.SpaceId is { } id && spaces.TryGetValue(id, out var s) ? s : null;
            var team = space is { Kind: SpaceKind.Team } ? "Team " + space.Name : null;
            var size = new DesignRow { Width = d.Width, Height = d.Height, Unit = d.Unit }.Size;
            return new DesignFacts(d.Id, d.Name, d.IsTemplate ? Templates : space is null ? Shared : Mine, d.IsTemplate ? "Vorlage" : team, size, d.UpdateDate);
        }).ToList();
        var labels = Labels(facts);
        string[] order = [Mine, Shared, Templates];
        return
        [
            .. order.SelectMany(group =>
            {
                var of = facts.Where(f => f.Group == group);
                return group == Templates ? of.OrderBy(f => f.Name, StringComparer.Create(Services.Fmt.Culture, ignoreCase: true)).ThenBy(f => f.Id) : of.OrderByDescending(f => f.Changed).ThenByDescending(f => f.Id);
            }).Select(f => new DesignChoice(f.Id, labels[f.Id], f.Group)),
        ];
    }

    /// <summary>
    /// The text of each design: its name, and only for names that occur more than once what tells them apart, tried in this order: the area, the size, the day and the minute of the last change.
    /// </summary>
    public static Dictionary<long, string> Labels(IReadOnlyCollection<DesignFacts> designs)
    {
        var labels = designs.ToDictionary(d => d.Id, d => d.Name);
        Func<DesignFacts, string?>[] details =
        [
            d => d.Area,
            d => d.Size,
            d => Services.Fmt.Date(d.Changed),
            d => Services.Fmt.Time(d.Changed),
        ];
        foreach (var detail in details)
        {
            foreach (var same in designs.GroupBy(d => labels[d.Id]).Where(g => g.Count() > 1 && g.Select(detail).Distinct().Count() > 1).ToList())
            {
                foreach (var design in same)
                {
                    // the personal area has no detail: the own design keeps its plain name, the template next to it says that it is one
                    labels[design.Id] = detail(design) is { } text ? $"{labels[design.Id]} · {text}" : labels[design.Id];
                }
            }
        }

        return labels;
    }
}
